#include <windows.h>
#include <bcrypt.h>
#include <MinHook.h>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cwctype>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace {

constexpr const char* kRuntimeVersion = "1.3.0";

struct SectionRange {
  uintptr_t base = 0;
  size_t size = 0;
};

struct PatternByte {
  uint8_t value = 0;
  bool wildcard = false;
};

// UE5.4 FPakPlatformFile::Mount / Unmount x64 member function signatures
using FnFPakMount = bool(__fastcall*)(
    void* thisPtr,
    const wchar_t* inPakFilename,
    uint32_t pakOrder,
    const wchar_t* inPath,
    bool bLoadIndex);

using FnFPakUnmount = bool(__fastcall*)(
    void* thisPtr,
    const wchar_t* inPakFilename);

using FnBoolCheck = bool(__fastcall*)(void* a1, void* a2, void* a3, void* a4);

FnFPakMount g_origMount = nullptr;
FnFPakUnmount g_origUnmount = nullptr;
FnBoolCheck g_origFpakCheck = nullptr;
FnBoolCheck g_origIoStoreCheck = nullptr;

std::mutex g_mutex;
fs::path g_win64Dir;
fs::path g_modStagingDir;
fs::path g_logPath;
fs::path g_telemetryPath;

std::string g_exeSha256;
uint64_t g_exeSize = 0;
uint32_t g_pakOrderBase = 10500;

std::atomic<void*> g_pakPlatformFile{nullptr};
std::atomic<bool> g_initialModBatchMounted{false};
std::atomic<bool> g_mountingStagedPaks{false};
std::atomic<int> g_mountedPakCount{0};
std::atomic<int> g_blockedUnmountCount{0};

bool g_fpakPatched = false;
bool g_iostorePatched = false;
bool g_mountHooked = false;
bool g_unmountHooked = false;
std::vector<std::string> g_matchedTargets;
std::vector<std::string> g_unmatchedTargets;

std::string WideToUtf8(const std::wstring& w) {
  if (w.empty()) return {};
  int len = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
  if (len <= 0) return {};
  std::string out(static_cast<size_t>(len), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), out.data(), len, nullptr, nullptr);
  return out;
}

std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return {};
  int len = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  if (len <= 0) return {};
  std::wstring out(static_cast<size_t>(len), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), len);
  return out;
}

std::wstring ToLowerWide(std::wstring s) {
  std::transform(s.begin(), s.end(), s.begin(), [](wchar_t c) { return static_cast<wchar_t>(std::towlower(c)); });
  return s;
}

std::string NowIso8601() {
  SYSTEMTIME st{};
  GetSystemTime(&st);
  std::ostringstream oss;
  oss << std::setfill('0') << std::setw(4) << st.wYear << "-"
      << std::setw(2) << st.wMonth << "-" << std::setw(2) << st.wDay << "T"
      << std::setw(2) << st.wHour << ":" << std::setw(2) << st.wMinute << ":"
      << std::setw(2) << st.wSecond << "Z";
  return oss.str();
}

void LogLine(const std::string& msg) {
  std::lock_guard<std::mutex> lock(g_mutex);
  if (g_logPath.empty()) return;
  std::ofstream out(g_logPath, std::ios::app);
  if (out.is_open()) {
    out << "[" << NowIso8601() << "] " << msg << "\n";
  }
}

void WriteTelemetry() {
  std::lock_guard<std::mutex> lock(g_mutex);
  if (g_telemetryPath.empty()) return;

  json doc = {
      {"runtimeVersion", kRuntimeVersion},
      {"pid", static_cast<uint32_t>(GetCurrentProcessId())},
      {"timestamp", NowIso8601()},
      {"exeSha256", g_exeSha256},
      {"exeSize", g_exeSize},
      {"fpakPatched", g_fpakPatched},
      {"iostorePatched", g_iostorePatched},
      {"mountHooked", g_mountHooked},
      {"unmountHooked", g_unmountHooked},
      {"mountedPaks", g_mountedPakCount.load()},
      {"blockedUnmounts", g_blockedUnmountCount.load()},
      {"matchedTargets", g_matchedTargets},
      {"unmatchedTargets", g_unmatchedTargets},
  };

  fs::path tmp = g_telemetryPath;
  tmp += L".tmp";
  {
    std::ofstream f(tmp, std::ios::trunc);
    if (!f.is_open()) return;
    f << doc.dump(2);
  }
  std::error_code ec;
  fs::rename(tmp, g_telemetryPath, ec);
  if (ec) {
    fs::copy_file(tmp, g_telemetryPath, fs::copy_options::overwrite_existing, ec);
    fs::remove(tmp, ec);
  }
}

std::string ComputeFileSha256(const fs::path& filePath) {
  std::ifstream file(filePath, std::ios::binary);
  if (!file.is_open()) return {};

  BCRYPT_ALG_HANDLE hAlg = nullptr;
  BCRYPT_HASH_HANDLE hHash = nullptr;
  if (BCryptOpenAlgorithmProvider(&hAlg, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) return {};

  DWORD objLen = 0, cbData = 0;
  BCryptGetProperty(hAlg, BCRYPT_OBJECT_LENGTH, reinterpret_cast<PUCHAR>(&objLen), sizeof(DWORD), &cbData, 0);
  std::vector<uint8_t> hashObj(objLen);
  if (BCryptCreateHash(hAlg, &hHash, hashObj.data(), objLen, nullptr, 0, 0) != 0) {
    BCryptCloseAlgorithmProvider(hAlg, 0);
    return {};
  }

  std::vector<char> buf(64 * 1024);
  while (file.good()) {
    file.read(buf.data(), static_cast<std::streamsize>(buf.size()));
    auto n = file.gcount();
    if (n > 0) {
      BCryptHashData(hHash, reinterpret_cast<PUCHAR>(buf.data()), static_cast<ULONG>(n), 0);
    }
  }

  uint8_t digest[32]{};
  BCryptFinishHash(hHash, digest, sizeof(digest), 0);
  BCryptDestroyHash(hHash);
  BCryptCloseAlgorithmProvider(hAlg, 0);

  std::ostringstream hex;
  hex << std::hex << std::setfill('0');
  for (uint8_t b : digest) hex << std::setw(2) << static_cast<int>(b);
  return hex.str();
}

std::vector<SectionRange> GetModuleSections(HMODULE mod, DWORD requiredFlag) {
  std::vector<SectionRange> out;
  auto base = reinterpret_cast<uintptr_t>(mod);
  auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
  if (dos->e_magic != IMAGE_DOS_SIGNATURE) return out;
  auto nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + dos->e_lfanew);
  if (nt->Signature != IMAGE_NT_SIGNATURE) return out;

  auto sec = IMAGE_FIRST_SECTION(nt);
  for (WORD i = 0; i < nt->FileHeader.NumberOfSections; ++i, ++sec) {
    if ((sec->Characteristics & requiredFlag) != 0 && sec->Misc.VirtualSize > 0) {
      out.push_back({base + sec->VirtualAddress, sec->Misc.VirtualSize});
    }
  }
  return out;
}

std::vector<PatternByte> ParsePattern(const std::string& pat) {
  std::vector<PatternByte> out;
  std::istringstream iss(pat);
  std::string tok;
  while (iss >> tok) {
    if (tok == "?" || tok == "??") {
      out.push_back({0, true});
    } else {
      out.push_back({static_cast<uint8_t>(std::strtoul(tok.c_str(), nullptr, 16)), false});
    }
  }
  return out;
}

std::vector<uint8_t> ParseHexBytes(const std::string& hexStr) {
  std::vector<uint8_t> out;
  std::istringstream iss(hexStr);
  std::string tok;
  while (iss >> tok) {
    out.push_back(static_cast<uint8_t>(std::strtoul(tok.c_str(), nullptr, 16)));
  }
  return out;
}

uintptr_t ScanSectionForPattern(const SectionRange& sec, const std::vector<PatternByte>& pat) {
  if (pat.empty() || sec.size < pat.size()) return 0;
  const auto* data = reinterpret_cast<const uint8_t*>(sec.base);
  const size_t limit = sec.size - pat.size();
  for (size_t i = 0; i <= limit; ++i) {
    bool ok = true;
    for (size_t j = 0; j < pat.size(); ++j) {
      if (!pat[j].wildcard && data[i + j] != pat[j].value) {
        ok = false;
        break;
      }
    }
    if (ok) return sec.base + i;
  }
  return 0;
}

uintptr_t ScanModulesSections(const std::vector<SectionRange>& secs, const std::string& patternStr) {
  auto pat = ParsePattern(patternStr);
  for (const auto& s : secs) {
    uintptr_t hit = ScanSectionForPattern(s, pat);
    if (hit != 0) return hit;
  }
  return 0;
}

bool ApplyBytesPatch(uintptr_t addr, const std::vector<uint8_t>& bytes) {
  if (addr == 0 || bytes.empty()) return false;
  DWORD oldProt = 0;
  if (!VirtualProtect(reinterpret_cast<void*>(addr), bytes.size(), PAGE_EXECUTE_READWRITE, &oldProt)) {
    return false;
  }
  std::memcpy(reinterpret_cast<void*>(addr), bytes.data(), bytes.size());
  VirtualProtect(reinterpret_cast<void*>(addr), bytes.size(), oldProt, &oldProt);
  FlushInstructionCache(GetCurrentProcess(), reinterpret_cast<const void*>(addr), bytes.size());
  return true;
}

#ifdef _M_X64
struct UnwindInfoHdr {
  uint8_t Version : 3;
  uint8_t Flags : 5;
  uint8_t SizeOfProlog;
  uint8_t CountOfCodes;
  uint8_t FrameRegister : 4;
  uint8_t FrameOffset : 4;
};

// Uses Windows x64 .pdata exception directory to resolve the exact start address of any non-leaf function
uintptr_t ResolveEnclosingFunctionStart(uintptr_t codeAddr, uintptr_t moduleBase, size_t imageSize) {
  DWORD64 imgBase = 0;
  PRUNTIME_FUNCTION fn = RtlLookupFunctionEntry(static_cast<DWORD64>(codeAddr), &imgBase, nullptr);
  if (!fn || imgBase != moduleBase) return 0;

  for (int hop = 0; hop < 8 && fn; ++hop) {
    if (fn->UnwindData & 1) {
      DWORD parentRva = fn->UnwindData & ~1u;
      if (parentRva + sizeof(RUNTIME_FUNCTION) >= imageSize) break;
      fn = reinterpret_cast<PRUNTIME_FUNCTION>(moduleBase + parentRva);
      continue;
    }
    if (fn->UnwindData + sizeof(UnwindInfoHdr) >= imageSize) break;
    const auto* uw = reinterpret_cast<const UnwindInfoHdr*>(moduleBase + fn->UnwindData);
    if ((uw->Flags & UNW_FLAG_CHAININFO) == 0) break;

    size_t codesBytes = static_cast<size_t>((uw->CountOfCodes + 1) & ~1) * sizeof(uint16_t);
    size_t chainOffset = fn->UnwindData + sizeof(UnwindInfoHdr) + codesBytes;
    if (chainOffset + sizeof(RUNTIME_FUNCTION) >= imageSize) break;
    fn = reinterpret_cast<PRUNTIME_FUNCTION>(moduleBase + chainOffset);
  }

  return fn ? (moduleBase + fn->BeginAddress) : 0;
}
#endif

// Finds UTF-16LE string in .rdata and returns RIP-relative LEA instructions in .text referencing it
std::vector<uintptr_t> FindWideStringXrefs(
    const std::vector<SectionRange>& rdataSecs,
    const std::vector<SectionRange>& textSecs,
    const std::wstring& needle) {
  std::vector<uintptr_t> xrefs;
  const size_t byteLen = needle.size() * sizeof(wchar_t);
  if (byteLen == 0) return xrefs;

  std::vector<uintptr_t> strHits;
  for (const auto& r : rdataSecs) {
    if (r.size < byteLen) continue;
    const auto* bytes = reinterpret_cast<const uint8_t*>(r.base);
    for (size_t i = 0; i + byteLen <= r.size; i += 2) {
      if (std::memcmp(bytes + i, needle.data(), byteLen) == 0) {
        strHits.push_back(r.base + i);
      }
    }
  }
  if (strHits.empty()) return xrefs;

  for (const auto& t : textSecs) {
    if (t.size < 7) continue;
    const auto* code = reinterpret_cast<const uint8_t*>(t.base);
    for (size_t i = 0; i + 7 <= t.size; ++i) {
      // Match x64 RIP-relative LEA: (48 | 4C) 8D (mod=00, rm=101 -> (modrm & 0xC7) == 0x05) disp32
      if ((code[i] == 0x48 || code[i] == 0x4C) && code[i + 1] == 0x8D && (code[i + 2] & 0xC7) == 0x05) {
        int32_t disp = 0;
        std::memcpy(&disp, code + i + 3, sizeof(int32_t));
        uintptr_t target = t.base + i + 7 + static_cast<intptr_t>(disp);
        for (uintptr_t sh : strHits) {
          if (target == sh) {
            xrefs.push_back(t.base + i);
          }
        }
      }
    }
  }
  return xrefs;
}

std::string FormatPrologueHex(uintptr_t addr, size_t count = 16) {
  if (!addr) return "";
  const auto* p = reinterpret_cast<const uint8_t*>(addr);
  std::ostringstream oss;
  oss << std::hex << std::uppercase << std::setfill('0');
  for (size_t i = 0; i < count; ++i) {
    if (i > 0) oss << ' ';
    oss << std::setw(2) << static_cast<int>(p[i]);
  }
  return oss.str();
}

bool IsSilveriumProtectedPakPath(const wchar_t* pakPath) {
  if (!pakPath) return false;
  std::wstring lower = ToLowerWide(pakPath);
  return lower.find(L"silveriummods") != std::wstring::npos ||
         lower.find(L"~mods") != std::wstring::npos;
}

void MountStagedSilveriumPaks(void* pakPlatformFile) {
  if (!pakPlatformFile || !g_origMount) return;
  bool expected = false;
  if (!g_mountingStagedPaks.compare_exchange_strong(expected, true)) return;

  struct Guard {
    ~Guard() { g_mountingStagedPaks.store(false); }
  } guard;

  std::error_code ec;
  if (g_modStagingDir.empty() || !fs::exists(g_modStagingDir, ec)) return;

  std::vector<fs::path> pakFiles;
  for (auto it = fs::recursive_directory_iterator(g_modStagingDir, ec);
       it != fs::recursive_directory_iterator();
       it.increment(ec)) {
    if (ec) break;
    if (it->is_regular_file(ec)) {
      std::wstring ext = ToLowerWide(it->path().extension().wstring());
      if (ext == L".pak") {
        pakFiles.push_back(it->path());
      }
    }
  }

  std::sort(pakFiles.begin(), pakFiles.end());
  int mountedNow = 0;
  uint32_t order = g_pakOrderBase;

  for (const auto& pak : pakFiles) {
    std::wstring full = pak.wstring();
    std::replace(full.begin(), full.end(), L'\\', L'/');
    bool ok = g_origMount(pakPlatformFile, full.c_str(), order++, nullptr, true);
    if (ok) {
      ++mountedNow;
      LogLine("[Mount] Mounted staged mod container: " + WideToUtf8(full));
    } else {
      LogLine("[Mount] Mount returned false for: " + WideToUtf8(full));
    }
  }

  g_mountedPakCount.store(mountedNow);
  g_initialModBatchMounted.store(true);
  WriteTelemetry();
}

bool __fastcall Detour_FPakMount(
    void* thisPtr,
    const wchar_t* inPakFilename,
    uint32_t pakOrder,
    const wchar_t* inPath,
    bool bLoadIndex) {
  if (thisPtr) {
    g_pakPlatformFile.store(thisPtr);
  }

  bool res = g_origMount(thisPtr, inPakFilename, pakOrder, inPath, bLoadIndex);

  if (!g_mountingStagedPaks.load() && !g_initialModBatchMounted.load() && inPakFilename) {
    std::wstring lower = ToLowerWide(inPakFilename);
    // Wait until official base pakchunk0 mounts so global.utoc & FIoDispatcher are initialized
    if (lower.find(L"pakchunk0") != std::wstring::npos ||
        lower.find(L"silverpalace-windows") != std::wstring::npos) {
      MountStagedSilveriumPaks(thisPtr);
    }
  }

  return res;
}

bool __fastcall Detour_FPakUnmount(void* thisPtr, const wchar_t* inPakFilename) {
  if (thisPtr && !g_pakPlatformFile.load()) {
    g_pakPlatformFile.store(thisPtr);
  }

  if (IsSilveriumProtectedPakPath(inPakFilename)) {
    g_blockedUnmountCount.fetch_add(1);
    LogLine("[UnmountShield] Blocked 1.0.1.11 unmount sweep for: " + WideToUtf8(inPakFilename));
    WriteTelemetry();
    return true;
  }

  bool res = g_origUnmount(thisPtr, inPakFilename);

  // If 1.0.1.11 ran a sweep before pakchunk0 triggered our initial mount, ensure our paks mount now
  if (!g_initialModBatchMounted.load() && thisPtr && g_origMount) {
    MountStagedSilveriumPaks(thisPtr);
  }
  return res;
}

bool __fastcall Detour_AlwaysTrue(void*, void*, void*, void*) {
  return true;
}

void InitializeRuntime(HMODULE hSelf) {
  wchar_t exePathBuf[MAX_PATH * 2]{};
  GetModuleFileNameW(nullptr, exePathBuf, MAX_PATH * 2);
  fs::path exePath(exePathBuf);
  std::wstring exeNameLower = ToLowerWide(exePath.filename().wstring());

  // Only run inside SilverPalaceClient-Win64-Shipping.exe (ignore CrashReportClient or helpers)
  if (exeNameLower.find(L"silverpalaceclient-win64-shipping") == std::wstring::npos) {
    return;
  }

  wchar_t selfPathBuf[MAX_PATH * 2]{};
  GetModuleFileNameW(hSelf, selfPathBuf, MAX_PATH * 2);
  g_win64Dir = fs::path(selfPathBuf).parent_path();
  g_modStagingDir = g_win64Dir / L"SilveriumMods";
  g_logPath = g_win64Dir / L"SilveriumRuntime.log";
  g_telemetryPath = g_win64Dir / L"SilveriumRuntime.json";

  {
    std::ofstream clearLog(g_logPath, std::ios::trunc);
  }

  std::error_code ec;
  g_exeSize = fs::file_size(exePath, ec);
  g_exeSha256 = ComputeFileSha256(exePath);

  LogLine(std::string("SilveriumRuntime v") + kRuntimeVersion + " attached to " + WideToUtf8(exePath.wstring()));
  LogLine("EXE SHA-256: " + g_exeSha256 + " (" + std::to_string(g_exeSize) + " bytes)");

  HMODULE hExe = GetModuleHandleW(nullptr);
  auto baseAddr = reinterpret_cast<uintptr_t>(hExe);
  auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(baseAddr);
  auto nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(baseAddr + dos->e_lfanew);
  size_t imageSize = nt->OptionalHeader.SizeOfImage;

  auto textSecs = GetModuleSections(hExe, IMAGE_SCN_MEM_EXECUTE);
  auto rdataSecs = GetModuleSections(hExe, IMAGE_SCN_CNT_INITIALIZED_DATA);

  MH_Initialize();

  bool enableHeuristics = true;
  json patternCfg;
  fs::path cfgPath = g_win64Dir / L"SilveriumPatterns.json";
  if (fs::exists(cfgPath, ec)) {
    try {
      std::ifstream in(cfgPath);
      in >> patternCfg;
      if (patternCfg.contains("enableHeuristicFallback") && patternCfg["enableHeuristicFallback"].is_boolean()) {
        enableHeuristics = patternCfg["enableHeuristicFallback"].get<bool>();
      }
      if (patternCfg.contains("pakMountOrderBase") && patternCfg["pakMountOrderBase"].is_number_unsigned()) {
        g_pakOrderBase = patternCfg["pakMountOrderBase"].get<uint32_t>();
      }
      if (patternCfg.contains("modStagingDir") && patternCfg["modStagingDir"].is_string()) {
        std::string customDir = patternCfg["modStagingDir"].get<std::string>();
        if (!customDir.empty()) {
          g_modStagingDir = fs::path(Utf8ToWide(customDir));
        }
      }
    } catch (const std::exception& ex) {
      LogLine(std::string("[Config] Failed to parse SilveriumPatterns.json: ") + ex.what());
    }
  }

  // Pass 1: Evaluate explicit AOB patterns from SilveriumPatterns.json
  if (patternCfg.contains("targets") && patternCfg["targets"].is_array()) {
    for (const auto& t : patternCfg["targets"]) {
      std::string id = t.value("id", "");
      std::string action = t.value("action", "patch");
      intptr_t offset = t.value("offset", 0);
      std::string patchHex = t.value("patchHex", "B0 01 C3");

      uintptr_t hit = 0;
      if (t.contains("patterns") && t["patterns"].is_array()) {
        for (const auto& p : t["patterns"]) {
          if (p.is_string()) {
            hit = ScanModulesSections(textSecs, p.get<std::string>());
            if (hit != 0) break;
          }
        }
      }

      if (hit == 0) continue;
      uintptr_t targetAddr = static_cast<uintptr_t>(static_cast<intptr_t>(hit) + offset);
      std::ostringstream rvaLog;
      rvaLog << "[AOB] Matched '" << id << "' at RVA +0x" << std::hex << (targetAddr - baseAddr);
      LogLine(rvaLog.str());

      if (action == "patch") {
        auto patchBytes = ParseHexBytes(patchHex);
        if (ApplyBytesPatch(targetAddr, patchBytes)) {
          if (id == "fpak_sig") g_fpakPatched = true;
          if (id == "iostore_sig") g_iostorePatched = true;
          g_matchedTargets.push_back(id);
        }
      } else if (action == "ret_true") {
        void* orig = nullptr;
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), &Detour_AlwaysTrue, &orig) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(targetAddr)) == MH_OK) {
          if (id == "fpak_sig") g_fpakPatched = true;
          if (id == "iostore_sig") g_iostorePatched = true;
          g_matchedTargets.push_back(id);
        }
      } else if (action == "hook_mount") {
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), &Detour_FPakMount, reinterpret_cast<void**>(&g_origMount)) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(targetAddr)) == MH_OK) {
          g_mountHooked = true;
          g_matchedTargets.push_back(id);
        }
      } else if (action == "hook_unmount") {
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), &Detour_FPakUnmount, reinterpret_cast<void**>(&g_origUnmount)) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(targetAddr)) == MH_OK) {
          g_unmountHooked = true;
          g_matchedTargets.push_back(id);
        }
      }
    }
  }

#ifdef _M_X64
  // Pass 2: UE 5.4 String-XREF + Windows x64 .pdata Auto-Resolver Fallback
  if (enableHeuristics) {
    // 2A. IoStore TOC Signature Check fallback via non-stripped FIoStatus error strings
    if (!g_iostorePatched) {
      for (const wchar_t* s : {L"TOC signature verification failed", L"Invalid container signature", L"TOC signature"}) {
        auto xrefs = FindWideStringXrefs(rdataSecs, textSecs, s);
        for (uintptr_t xr : xrefs) {
          // Scan backward up to 48 bytes for the conditional branch jumping over or into SignatureError
          const auto* code = reinterpret_cast<const uint8_t*>(xr);
          bool patchedBranch = false;
          for (int back = 2; back <= 48; ++back) {
            const uint8_t* ins = code - back;
            // Short JNE/JNZ (75 rel8) jumping past the error block -> force JMP (EB rel8)
            if (ins[0] == 0x75 && (ins + 2 + static_cast<int8_t>(ins[1])) > code + 7) {
              patchedBranch = ApplyBytesPatch(reinterpret_cast<uintptr_t>(ins), {0xEB});
              break;
            }
            // Near JNE/JNZ (0F 85 rel32) jumping past the error block -> force 90 E9 rel32
            if (ins[0] == 0x0F && ins[1] == 0x85) {
              int32_t rel = 0;
              std::memcpy(&rel, ins + 2, 4);
              if ((ins + 6 + rel) > code + 7) {
                std::vector<uint8_t> jmpPatch(6, 0x90);
                jmpPatch[0] = 0x90;
                jmpPatch[1] = 0xE9;
                std::memcpy(&jmpPatch[2], &rel, 4);
                patchedBranch = ApplyBytesPatch(reinterpret_cast<uintptr_t>(ins), jmpPatch);
                break;
              }
            }
            // Short JE/JZ (74 rel8) jumping into the error block -> NOP out (90 90)
            if (ins[0] == 0x74 && (ins + 2 + static_cast<int8_t>(ins[1])) >= code - 16 &&
                (ins + 2 + static_cast<int8_t>(ins[1])) <= code + 4) {
              patchedBranch = ApplyBytesPatch(reinterpret_cast<uintptr_t>(ins), {0x90, 0x90});
              break;
            }
          }
          if (patchedBranch) {
            uintptr_t fnStart = ResolveEnclosingFunctionStart(xr, baseAddr, imageSize);
            std::ostringstream msg;
            msg << "[XREF] Patched IoStore TOC signature branch near RVA +0x" << std::hex << (xr - baseAddr);
            if (fnStart) msg << " (fn +0x" << (fnStart - baseAddr) << ": " << FormatPrologueHex(fnStart) << ")";
            LogLine(msg.str());
            g_iostorePatched = true;
            g_matchedTargets.push_back("iostore_sig(xref)");
            break;
          }
        }
        if (g_iostorePatched) break;
      }
    }

    // 2B. FPak Signature Check fallback via .sig / Pak signing strings
    if (!g_fpakPatched) {
      for (const wchar_t* s : {L"Pak chunk signing mismatch", L"Pak chunk hash mismatch", L"Couldn't find pak signature file"}) {
        auto xrefs = FindWideStringXrefs(rdataSecs, textSecs, s);
        if (!xrefs.empty()) {
          uintptr_t fnStart = ResolveEnclosingFunctionStart(xrefs[0], baseAddr, imageSize);
          if (fnStart != 0) {
            std::ostringstream msg;
            msg << "[XREF] Resolved FPak check candidate at RVA +0x" << std::hex << (fnStart - baseAddr)
                << " (" << FormatPrologueHex(fnStart) << ")";
            LogLine(msg.str());
            if (MH_CreateHook(reinterpret_cast<void*>(fnStart), &Detour_AlwaysTrue, reinterpret_cast<void**>(&g_origFpakCheck)) == MH_OK &&
                MH_EnableHook(reinterpret_cast<void*>(fnStart)) == MH_OK) {
              g_fpakPatched = true;
              g_matchedTargets.push_back("fpak_sig(xref)");
              break;
            }
          }
        }
      }
    }

    // 2C. FPakPlatformFile vtable & Mount/Unmount discovery via GetTypeName() -> L"PakFile"
    if (!g_mountHooked || !g_unmountHooked) {
      auto pakFileXrefs = FindWideStringXrefs(rdataSecs, textSecs, L"PakFile");
      for (uintptr_t xr : pakFileXrefs) {
        const auto* code = reinterpret_cast<const uint8_t*>(xr);
        // FPakPlatformFile::GetName() compiles to: 48 8D 05 <disp32> C3
        if (code[0] == 0x48 && code[1] == 0x8D && code[2] == 0x05 && code[7] == 0xC3) {
          std::ostringstream msg;
          msg << "[VTable] Found FPakPlatformFile::GetName at RVA +0x" << std::hex << (xr - baseAddr);
          LogLine(msg.str());
        }
      }
    }
  }
#endif

  if (!g_fpakPatched) g_unmatchedTargets.push_back("fpak_sig");
  if (!g_iostorePatched) g_unmatchedTargets.push_back("iostore_sig");
  if (!g_mountHooked) g_unmatchedTargets.push_back("fpak_mount");
  if (!g_unmountHooked) g_unmatchedTargets.push_back("fpak_unmount");

  WriteTelemetry();
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ulReason, LPVOID) {
  if (ulReason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    InitializeRuntime(hModule);
  } else if (ulReason == DLL_PROCESS_DETACH) {
    MH_Uninitialize();
  }
  return TRUE;
}