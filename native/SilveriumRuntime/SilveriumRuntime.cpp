#include <windows.h>
#include <bcrypt.h>
#include <MinHook.h>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwctype>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace {

constexpr const char* kRuntimeVersion = "1.8.0-studio";
constexpr const wchar_t* kStudioPipeName = L"\\\\.\\pipe\\silverium-studio";
constexpr UINT kWmSilveriumExec = WM_APP + 0x517;

constexpr const char* kBuiltinFpakPattern =
    "40 55 53 56 57 41 56 41 57 48 8D 6C 24 D1 48 81 EC 88 00 00 00 48 8B 05 ? ? ? ? 48 33 C4 48 89 45 17 83 39 00 49 8B F8 4C 8B F1 75 ?";
constexpr const char* kBuiltinIoStorePattern =
    "49 8B 07 48 3B 85 ? ? ? ? 75 ? 49 8B 47 08 48 3B 85 ? ? ? ? 75 ? 41 8B 47 10 3B 85 ? ? ? ? 75 ?";

struct SectionRange {
  std::string name;
  uintptr_t base = 0;
  size_t size = 0;
  DWORD characteristics = 0;
};

struct PatternByte {
  uint8_t value = 0;
  bool wildcard = false;
};

using FnFPakMount = bool(__fastcall*)(
    void* thisPtr,
    const wchar_t* inPakFilename,
    uint32_t pakOrder,
    const wchar_t* inPath,
    bool bLoadIndex,
    void* outPakListEntry);

struct UeFString {
  const wchar_t* data = nullptr;
  int32_t num = 0;
  int32_t max = 0;
};

UeFString MakeUeFString(const std::wstring& s) {
  if (s.empty()) return {};
  const int32_t n = static_cast<int32_t>(s.size() + 1);
  return {s.c_str(), n, n};
}

const wchar_t* ReadUeFStringPtr(const UeFString* s) {
  if (!s || !s->data || s->num <= 0) return nullptr;
  return s->data;
}

using FnFPakUnmountDelegate = bool(__fastcall*)(
    void* thisPtr,
    const UeFString* inPakFilename);

using FnFPakUnmountRaw = bool(__fastcall*)(
    void* thisPtr,
    const wchar_t* inPakFilename);

FnFPakMount g_origMount = nullptr;
FnFPakUnmountDelegate g_origUnmountDelegate = nullptr;
FnFPakUnmountRaw g_origUnmountRaw = nullptr;

bool HasUnmountHook() {
  return g_origUnmountDelegate != nullptr || g_origUnmountRaw != nullptr;
}

bool CallOrigUnmount(void* pakPlatform, const std::wstring& normalized) {
  if (g_origUnmountDelegate) {
    UeFString fstr = MakeUeFString(normalized);
    return g_origUnmountDelegate(pakPlatform, &fstr);
  }
  if (g_origUnmountRaw) {
    return g_origUnmountRaw(pakPlatform, normalized.c_str());
  }
  return false;
}

std::mutex g_mutex;
fs::path g_exePath;
fs::path g_win64Dir;
fs::path g_appDataRuntimeDir;
fs::path g_modStagingDir;
fs::path g_logPath;
fs::path g_telemetryPath;
fs::path g_fallbackTelemetryPath;

std::string g_exeSha256;
uint64_t g_exeSize = 0;
uint32_t g_pakOrderBase = 10500;
std::atomic<uint32_t> g_hotReloadOrder{20000};

std::atomic<void*> g_pakPlatformFile{nullptr};
std::atomic<bool> g_initialModBatchMounted{false};
std::atomic<bool> g_mountingStagedPaks{false};
std::atomic<int> g_mountedPakCount{0};
std::atomic<int> g_hotMountedCount{0};
std::atomic<int> g_blockedUnmountCount{0};
std::atomic<bool> g_shuttingDown{false};

HWND g_gameHwnd = nullptr;
std::atomic<WNDPROC> g_origWndProc{nullptr};
std::mutex g_wndHookMutex;
std::mutex g_pakOpMutex;
std::mutex g_pendingReqMutex;
std::atomic<uint64_t> g_nextReqId{1};
std::atomic<int> g_activePipeClients{0};
HANDLE g_workerThread = nullptr;

bool g_fpakPatched = false;
bool g_iostorePatched = false;
bool g_mountHooked = false;
bool g_unmountHooked = false;
uintptr_t g_mountFuncStart = 0;
std::vector<std::string> g_matchedTargets;
std::vector<std::string> g_unmatchedTargets;

struct MountedPakInfo {
  std::wstring path;
  uint32_t priority = 0;
  bool startup = false;
};

std::mutex g_mountMapMutex;
std::map<std::wstring, MountedPakInfo> g_mountedPaks;
thread_local bool t_intentionalUnmount = false;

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

std::wstring NormalizePakKey(std::wstring p) {
  std::replace(p.begin(), p.end(), L'\\', L'/');
  return ToLowerWide(std::move(p));
}

void RecordMountedPak(const std::wstring& normalizedPath, uint32_t priority, bool startup) {
  std::lock_guard<std::mutex> lock(g_mountMapMutex);
  std::wstring key = NormalizePakKey(normalizedPath);
  g_mountedPaks[key] = MountedPakInfo{normalizedPath, priority, startup};
}

void EraseMountedPak(const std::wstring& path) {
  std::lock_guard<std::mutex> lock(g_mountMapMutex);
  g_mountedPaks.erase(NormalizePakKey(path));
}

void DecrementMountedPakCount() {
  int cur = g_mountedPakCount.load();
  while (cur > 0 && !g_mountedPakCount.compare_exchange_weak(cur, cur - 1)) {
  }
}

uint32_t ClampPakOrderForPatchSuffix(const std::wstring& pakPath, uint32_t requestedOrder) {
  size_t slashPos = pakPath.find_last_of(L"/\\");
  std::wstring fileName = ToLowerWide(slashPos == std::wstring::npos ? pakPath : pakPath.substr(slashPos + 1));
  constexpr const wchar_t* kPatchSuffix = L"_p.pak";
  constexpr size_t kSuffixLen = 6;
  if (fileName.size() <= kSuffixLen || fileName.compare(fileName.size() - kSuffixLen, kSuffixLen, kPatchSuffix) != 0) {
    return requestedOrder;
  }

  std::wstring stem = fileName.substr(0, fileName.size() - kSuffixLen);
  size_t usPos = stem.find_last_of(L'_');
  if (usPos == std::wstring::npos || usPos + 1 >= stem.size()) {
    return requestedOrder;
  }

  std::wstring numStr = stem.substr(usPos + 1);
  uint64_t patchNum = 0;
  constexpr uint64_t kMaxSafePatch = UINT64_MAX / 100ULL;
  for (wchar_t c : numStr) {
    if (c < L'0' || c > L'9') {
      return requestedOrder;
    }
    uint64_t digit = static_cast<uint64_t>(c - L'0');
    if (patchNum > (kMaxSafePatch - digit) / 10ULL) {
      patchNum = kMaxSafePatch;
      break;
    }
    patchNum = patchNum * 10ULL + digit;
  }

  uint64_t boost = patchNum * 100ULL;
  constexpr uint64_t kSafeInt32Max = 2147483600ULL;
  if (boost >= kSafeInt32Max) {
    return 1u;
  }
  if (boost + requestedOrder > kSafeInt32Max) {
    return static_cast<uint32_t>(kSafeInt32Max - boost);
  }
  return requestedOrder;
}

fs::path ResolveAppDataRuntimeDir() {
  wchar_t buf[MAX_PATH * 2]{};
  DWORD n = GetEnvironmentVariableW(L"APPDATA", buf, MAX_PATH * 2);
  if (n > 0 && n < MAX_PATH * 2) {
    fs::path dir = fs::path(buf) / L"Silverium" / L"Runtime";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return dir;
  }
  return {};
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

void WriteAtomicJsonFile(const fs::path& targetPath, const std::string& serialized) {
  if (targetPath.empty()) return;
  fs::path tmp = targetPath;
  tmp += L".tmp";
  {
    std::ofstream f(tmp, std::ios::trunc);
    if (!f.is_open()) return;
    f << serialized;
  }
  std::error_code ec;
  fs::rename(tmp, targetPath, ec);
  if (ec) {
    fs::copy_file(tmp, targetPath, fs::copy_options::overwrite_existing, ec);
    fs::remove(tmp, ec);
  }
}

void WriteTelemetry() {
  std::lock_guard<std::mutex> lock(g_mutex);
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
      {"liveSwapReady", g_mountHooked && HasUnmountHook()},
      {"mountedPaks", g_mountedPakCount.load()},
      {"hotMountedPaks", g_hotMountedCount.load()},
      {"blockedUnmounts", g_blockedUnmountCount.load()},
      {"studioPipeReady", true},
      {"matchedTargets", g_matchedTargets},
      {"unmatchedTargets", g_unmatchedTargets},
  };
  const std::string payload = doc.dump(2);
  WriteAtomicJsonFile(g_telemetryPath, payload);
  WriteAtomicJsonFile(g_fallbackTelemetryPath, payload);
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

std::vector<SectionRange> GetAllSections(HMODULE mod) {
  std::vector<SectionRange> out;
  auto base = reinterpret_cast<uintptr_t>(mod);
  auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
  if (dos->e_magic != IMAGE_DOS_SIGNATURE) return out;
  auto nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + dos->e_lfanew);
  if (nt->Signature != IMAGE_NT_SIGNATURE) return out;

  auto sec = IMAGE_FIRST_SECTION(nt);
  for (WORD i = 0; i < nt->FileHeader.NumberOfSections; ++i, ++sec) {
    if (sec->Misc.VirtualSize > 0) {
      char nm[9]{};
      std::memcpy(nm, sec->Name, 8);
      out.push_back({nm, base + sec->VirtualAddress, sec->Misc.VirtualSize, sec->Characteristics});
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

struct FuncBounds {
  uintptr_t start = 0;
  uintptr_t end = 0;
};

FuncBounds LookupFunctionBounds(uintptr_t codeAddr, uintptr_t moduleBase, size_t imageSize) {
  DWORD64 imgBase = 0;
  PRUNTIME_FUNCTION fn = RtlLookupFunctionEntry(static_cast<DWORD64>(codeAddr), &imgBase, nullptr);
  if (!fn || imgBase != moduleBase) return {};

  uintptr_t endAddr = moduleBase + fn->EndAddress;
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

  if (!fn) return {};
  uintptr_t startAddr = moduleBase + fn->BeginAddress;
  if (endAddr <= startAddr) endAddr = moduleBase + fn->EndAddress;
  return {startAddr, endAddr};
}
#endif

std::vector<uintptr_t> FindWideStringXrefs(
    const std::vector<SectionRange>& rdataSecs,
    const std::vector<SectionRange>& textSecs,
    const std::wstring& needle,
    bool requireNullTerminator) {
  std::vector<uintptr_t> xrefs;
  const size_t charCount = needle.size() + (requireNullTerminator ? 1 : 0);
  const size_t byteLen = charCount * sizeof(wchar_t);
  if (byteLen == 0) return xrefs;

  std::set<uintptr_t> strHits;
  for (const auto& r : rdataSecs) {
    if (r.size < byteLen) continue;
    const auto* bytes = reinterpret_cast<const uint8_t*>(r.base);
    for (size_t i = 0; i + byteLen <= r.size; i += 2) {
      if (std::memcmp(bytes + i, needle.c_str(), byteLen) == 0) {
        if (requireNullTerminator && i >= 2) {
          uint16_t prev = *reinterpret_cast<const uint16_t*>(bytes + i - 2);
          if ((prev >= '0' && prev <= '9') || (prev >= 'A' && prev <= 'Z') ||
              (prev >= 'a' && prev <= 'z') || prev == '_') {
            continue;
          }
        }
        strHits.insert(r.base + i);
      }
    }
  }
  if (strHits.empty()) return xrefs;

  for (const auto& t : textSecs) {
    if (t.size < 7) continue;
    const auto* code = reinterpret_cast<const uint8_t*>(t.base);
    for (size_t i = 0; i + 7 <= t.size; ++i) {
      if ((code[i] == 0x48 || code[i] == 0x4C) && code[i + 1] == 0x8D && (code[i + 2] & 0xC7) == 0x05) {
        int32_t disp = 0;
        std::memcpy(&disp, code + i + 3, sizeof(int32_t));
        uintptr_t target = t.base + i + 7 + static_cast<intptr_t>(disp);
        if (strHits.count(target) > 0) {
          xrefs.push_back(t.base + i);
        }
      }
    }
  }
  return xrefs;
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
  if (g_modStagingDir.empty() || !fs::exists(g_modStagingDir, ec)) {
    g_initialModBatchMounted.store(true);
    WriteTelemetry();
    return;
  }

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
    uint32_t requestedOrder = order++;
    uint32_t usedOrder = ClampPakOrderForPatchSuffix(full, requestedOrder);
    if (usedOrder != requestedOrder) {
      LogLine("[Mount] Clamped pak order for '" + WideToUtf8(full) + "' from " +
              std::to_string(requestedOrder) + " to " + std::to_string(usedOrder));
    }
    bool ok = g_origMount(pakPlatformFile, full.c_str(), usedOrder, nullptr, true, nullptr);
    if (ok) {
      ++mountedNow;
      RecordMountedPak(full, usedOrder, true);
      LogLine("[Mount] Mounted staged mod container: " + WideToUtf8(full));
    } else {
      LogLine("[Mount] Mount returned false for: " + WideToUtf8(full));
    }
  }

  g_mountedPakCount.store(mountedNow);
  g_initialModBatchMounted.store(true);
  WriteTelemetry();
}

// ============================================================================
// GAME-THREAD DISPATCHER (Via Main Game HWND WndProc)
// ============================================================================
struct PakOpRequest {
  enum class Op { Mount, Unmount } op = Op::Mount;
  std::wstring pakPath;
  uint32_t priority = 0;
  std::atomic<bool> claimed{false};
  bool ok = false;
  std::string error;
};

std::map<uint64_t, std::shared_ptr<PakOpRequest>> g_pendingReqs;

void ExecuteHotMountDirect(PakOpRequest* req) {
  if (!req) return;
  void* pakPlatform = g_pakPlatformFile.load();
  if (!pakPlatform || !g_origMount) {
    req->ok = false;
    req->error = "FPakPlatformFile instance not ready yet.";
    return;
  }

  std::wstring normalized = req->pakPath;
  std::replace(normalized.begin(), normalized.end(), L'\\', L'/');

  std::wstring existingPath;
  bool alreadyMounted = false;
  {
    std::lock_guard<std::mutex> lock(g_mountMapMutex);
    auto it = g_mountedPaks.find(NormalizePakKey(normalized));
    if (it != g_mountedPaks.end()) {
      alreadyMounted = true;
      existingPath = it->second.path;
    }
  }

  if (alreadyMounted && HasUnmountHook()) {
    t_intentionalUnmount = true;
    bool unmounted = CallOrigUnmount(pakPlatform, existingPath);
    t_intentionalUnmount = false;
    if (unmounted) {
      EraseMountedPak(existingPath);
      DecrementMountedPakCount();
      LogLine("[StudioHotMount] Unmounted existing '" + WideToUtf8(existingPath) + "' before remount.");
    } else {
      LogLine("[StudioHotMount] Existing unmount returned false for '" + WideToUtf8(existingPath) + "', continuing remount.");
    }
  }

  uint32_t mountOrder = ClampPakOrderForPatchSuffix(normalized, req->priority);
  if (mountOrder != req->priority) {
    LogLine("[StudioHotMount] Clamped pak order for '" + WideToUtf8(normalized) + "' from " +
            std::to_string(req->priority) + " to " + std::to_string(mountOrder));
  }

  bool ok = g_origMount(pakPlatform, normalized.c_str(), mountOrder, nullptr, true, nullptr);
  req->ok = ok;
  if (ok) {
    RecordMountedPak(normalized, mountOrder, false);
    g_hotMountedCount.fetch_add(1);
    g_mountedPakCount.fetch_add(1);
    LogLine("[StudioHotMount] Mounted '" + WideToUtf8(normalized) + "' at priority " +
            std::to_string(mountOrder));
    WriteTelemetry();
  } else {
    req->error = "FPakPlatformFile::Mount returned false.";
    LogLine("[StudioHotMount] Failed to mount '" + WideToUtf8(normalized) + "'");
  }
}

void ExecuteUnmountDirect(PakOpRequest* req) {
  if (!req) return;
  void* pakPlatform = g_pakPlatformFile.load();
  if (!pakPlatform || !HasUnmountHook()) {
    req->ok = false;
    req->error = "Unmount hook not available on this game build";
    return;
  }

  std::wstring normalized = req->pakPath;
  std::replace(normalized.begin(), normalized.end(), L'\\', L'/');
  std::wstring key = NormalizePakKey(normalized);

  bool wasTracked = false;
  std::wstring trackedPath;
  {
    std::lock_guard<std::mutex> lock(g_mountMapMutex);
    auto it = g_mountedPaks.find(key);
    if (it != g_mountedPaks.end()) {
      wasTracked = true;
      trackedPath = it->second.path;
    } else {
      size_t slashPos = key.find_last_of(L'/');
      std::wstring targetName = slashPos == std::wstring::npos ? key : key.substr(slashPos + 1);
      int matchCount = 0;
      std::wstring singleMatch;
      for (const auto& kv : g_mountedPaks) {
        if (kv.first.find(L"silveriummods") == std::wstring::npos) continue;
        size_t s = kv.first.find_last_of(L'/');
        std::wstring entryName = s == std::wstring::npos ? kv.first : kv.first.substr(s + 1);
        if (entryName == targetName) {
          ++matchCount;
          singleMatch = kv.second.path;
        }
      }
      if (matchCount == 1) {
        wasTracked = true;
        trackedPath = singleMatch;
      }
    }
  }

  std::wstring targetPath = wasTracked ? trackedPath : normalized;

  t_intentionalUnmount = true;
  bool ok = CallOrigUnmount(pakPlatform, targetPath);
  t_intentionalUnmount = false;

  if (ok) {
    EraseMountedPak(targetPath);
    EraseMountedPak(normalized);
    if (wasTracked) {
      DecrementMountedPakCount();
    }
    req->ok = true;
    LogLine("[StudioHotUnmount] Unmounted '" + WideToUtf8(targetPath) + "'");
    WriteTelemetry();
  } else if (!wasTracked) {
    req->ok = true;
    LogLine("[StudioHotUnmount] Already unmounted '" + WideToUtf8(targetPath) + "'");
  } else {
    req->ok = false;
    req->error = "FPakPlatformFile::Unmount returned false.";
    LogLine("[StudioHotUnmount] Failed to unmount '" + WideToUtf8(targetPath) + "'");
  }
}

LRESULT CALLBACK SilveriumSubclassWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  if (msg == kWmSilveriumExec && wParam == 0x517E) {
    std::shared_ptr<PakOpRequest> req;
    const uint64_t reqId = static_cast<uint64_t>(lParam);
    {
      std::lock_guard<std::mutex> lock(g_pendingReqMutex);
      auto it = g_pendingReqs.find(reqId);
      if (it != g_pendingReqs.end()) {
        req = it->second;
        g_pendingReqs.erase(it);
      }
    }
    if (req && !req->claimed.exchange(true)) {
      if (req->op == PakOpRequest::Op::Unmount) {
        ExecuteUnmountDirect(req.get());
      } else {
        ExecuteHotMountDirect(req.get());
      }
    }
    return 1;
  }
  WNDPROC orig = g_origWndProc.load();
  return orig ? CallWindowProcW(orig, hwnd, msg, wParam, lParam)
              : DefWindowProcW(hwnd, msg, wParam, lParam);
}

BOOL CALLBACK FindProcessWindowCallback(HWND hwnd, LPARAM) {
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  if (pid == GetCurrentProcessId() && IsWindowVisible(hwnd) && GetWindowTextLengthW(hwnd) > 0) {
    g_gameHwnd = hwnd;
    return FALSE;
  }
  return TRUE;
}

void EnsureGameWindowHooked() {
  std::lock_guard<std::mutex> lock(g_wndHookMutex);
  if (g_gameHwnd && IsWindow(g_gameHwnd) && g_origWndProc.load() != nullptr) return;
  g_gameHwnd = nullptr;
  EnumWindows(FindProcessWindowCallback, 0);
  if (g_gameHwnd) {
    auto cur = reinterpret_cast<WNDPROC>(GetWindowLongPtrW(g_gameHwnd, GWLP_WNDPROC));
    if (cur && cur != &SilveriumSubclassWndProc) {
      g_origWndProc.store(cur);
      auto prev = reinterpret_cast<WNDPROC>(
          SetWindowLongPtrW(g_gameHwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(&SilveriumSubclassWndProc)));
      if (prev && prev != &SilveriumSubclassWndProc) {
        g_origWndProc.store(prev);
      }
      LogLine("[StudioPipe] Subclassed main game window for Game-Thread execution.");
    }
  }
}

bool DispatchPakOpGameThread(
    PakOpRequest::Op op,
    const std::wstring& pakPath,
    uint32_t priority,
    std::string& outErr) {
  std::lock_guard<std::mutex> opLock(g_pakOpMutex);

  auto req = std::make_shared<PakOpRequest>();
  req->op = op;
  req->pakPath = pakPath;
  req->priority = priority;

  EnsureGameWindowHooked();
  if (g_gameHwnd && IsWindow(g_gameHwnd) && g_origWndProc.load() != nullptr) {
    const uint64_t reqId = g_nextReqId.fetch_add(1);
    {
      std::lock_guard<std::mutex> lock(g_pendingReqMutex);
      g_pendingReqs[reqId] = req;
    }

    DWORD_PTR result = 0;
    LRESULT sent = SendMessageTimeoutW(
        g_gameHwnd,
        kWmSilveriumExec,
        0x517E,
        static_cast<LPARAM>(reqId),
        SMTO_NORMAL,
        8000,
        &result);

    {
      std::lock_guard<std::mutex> lock(g_pendingReqMutex);
      g_pendingReqs.erase(reqId);
    }

    if ((sent != 0 && result == 1) || req->claimed.load()) {
      outErr = req->error;
      return req->ok;
    }

    outErr = "Game thread busy (SendMessageTimeout timed out)";
    LogLine("[StudioPipe] " + outErr);
    return false;
  }

  if (!req->claimed.exchange(true)) {
    if (op == PakOpRequest::Op::Unmount) {
      ExecuteUnmountDirect(req.get());
    } else {
      ExecuteHotMountDirect(req.get());
    }
  }
  outErr = req->error;
  return req->ok;
}

// ============================================================================
// READ-ONLY UE5 REFLECTION PROBE (Runs ONLY on explicit `ue_probe` pipe cmd)
// ============================================================================
struct ProbeSection {
  uintptr_t base;
  size_t size;
  DWORD characteristics;
};

struct ProbeRegionCache {
  uintptr_t base;
  uintptr_t end;
  bool readable;
};

struct ProbeStats {
  bool ok;
  bool faulted;
  uintptr_t fnamePoolRva;
  uintptr_t guObjectArrayRva;
  uint32_t itemStride;
  uint32_t objectCount;
  uint32_t functionMatches;
  uint32_t pakMountMatches;
  uint32_t linesWritten;
  char error[192];
};

static bool IsReadableProtect(DWORD protect) {
  if (protect & (PAGE_GUARD | PAGE_NOACCESS)) return false;
  DWORD baseProt = protect & 0xFF;
  return baseProt == PAGE_READONLY ||
         baseProt == PAGE_READWRITE ||
         baseProt == PAGE_WRITECOPY ||
         baseProt == PAGE_EXECUTE_READ ||
         baseProt == PAGE_EXECUTE_READWRITE ||
         baseProt == PAGE_EXECUTE_WRITECOPY;
}

static bool IsRangeReadable(uintptr_t addr, size_t len, ProbeRegionCache* cache) {
  if (addr < 0x10000 || len == 0) return false;
  uintptr_t endAddr = addr + len;
  if (endAddr < addr) return false;

  uintptr_t cur = addr;
  while (cur < endAddr) {
    if (cache && cur >= cache->base && cur < cache->end) {
      if (!cache->readable) return false;
      cur = cache->end;
      continue;
    }
    MEMORY_BASIC_INFORMATION mbi{};
    if (VirtualQuery(reinterpret_cast<const void*>(cur), &mbi, sizeof(mbi)) == 0) {
      return false;
    }
    uintptr_t regBase = reinterpret_cast<uintptr_t>(mbi.BaseAddress);
    uintptr_t regEnd = regBase + mbi.RegionSize;
    bool ok = (mbi.State == MEM_COMMIT) && IsReadableProtect(mbi.Protect);
    if (cache) {
      cache->base = regBase;
      cache->end = regEnd;
      cache->readable = ok;
    }
    if (!ok) return false;
    if (regEnd <= cur) return false;
    cur = regEnd;
  }
  return true;
}

static bool SafeCopyBytes(void* dst, uintptr_t addr, size_t len, ProbeRegionCache* cache) {
  if (!IsRangeReadable(addr, len, cache)) return false;
  std::memcpy(dst, reinterpret_cast<const void*>(addr), len);
  return true;
}

static bool ReadFNameEntryAt(
    uintptr_t entryAddr,
    char* out,
    size_t outCap,
    size_t* outEntrySize,
    ProbeRegionCache* cache) {
  uint16_t header = 0;
  if (!SafeCopyBytes(&header, entryAddr, sizeof(header), cache)) return false;
  bool isWide = (header & 1) != 0;
  uint32_t len = (header >> 6) & 0x3FFu;
  if (len == 0 || len >= 256 || len + 1 > outCap) return false;

  if (!isWide) {
    if (!SafeCopyBytes(out, entryAddr + 2, len, cache)) return false;
    for (uint32_t i = 0; i < len; ++i) {
      unsigned char c = static_cast<unsigned char>(out[i]);
      if (c < 0x20 || c > 0x7E) return false;
    }
    out[len] = '\0';
    if (outEntrySize) {
      size_t sz = 2 + len;
      *outEntrySize = (sz + 1) & ~static_cast<size_t>(1);
    }
    return true;
  }

  wchar_t wbuf[256];
  if (len >= 256) return false;
  if (!SafeCopyBytes(wbuf, entryAddr + 2, static_cast<size_t>(len) * 2, cache)) return false;
  for (uint32_t i = 0; i < len; ++i) {
    wchar_t wc = wbuf[i];
    if (wc < 0x20 || wc > 0x7E) return false;
    out[i] = static_cast<char>(wc);
  }
  out[len] = '\0';
  if (outEntrySize) {
    *outEntrySize = 2 + static_cast<size_t>(len) * 2;
  }
  return true;
}

static bool ResolveFNameFromPool(
    uintptr_t fnamePoolAddr,
    uint32_t compIndex,
    char* out,
    size_t outCap,
    ProbeRegionCache* cache) {
  uint32_t block = compIndex >> 16;
  uint32_t offset = (compIndex & 0xFFFFu) * 2u;
  if (block >= 8192) return false;
  uintptr_t blockPtr = 0;
  if (!SafeCopyBytes(&blockPtr, fnamePoolAddr + 0x10 + static_cast<size_t>(block) * sizeof(uintptr_t), sizeof(blockPtr), cache)) {
    return false;
  }
  if (blockPtr < 0x10000) return false;
  return ReadFNameEntryAt(blockPtr + offset, out, outCap, nullptr, cache);
}

static bool ContainsIgnoreCaseAscii(const char* hay, const char* needle) {
  if (!hay || !needle || needle[0] == '\0') return false;
  size_t nlen = std::strlen(needle);
  for (const char* p = hay; *p != '\0'; ++p) {
    size_t i = 0;
    while (i < nlen && p[i] != '\0') {
      int a = std::tolower(static_cast<unsigned char>(p[i]));
      int b = std::tolower(static_cast<unsigned char>(needle[i]));
      if (a != b) break;
      ++i;
    }
    if (i == nlen) return true;
  }
  return false;
}

static bool AppendProbeLine(char* buf, size_t cap, size_t* used, const char* line) {
  size_t len = std::strlen(line);
  if (*used + len + 2 >= cap) return false;
  std::memcpy(buf + *used, line, len);
  *used += len;
  buf[(*used)++] = '\n';
  buf[*used] = '\0';
  return true;
}

static bool ValidateChunkedObjectArray(
    uintptr_t candidateObjObjectsAddr,
    uintptr_t fnamePoolAddr,
    uint32_t* outStride,
    uintptr_t* outChunksPtr,
    int32_t* outNumElements,
    ProbeRegionCache* cache) {
  struct RawChunked {
    uintptr_t objects;
    uintptr_t preAllocated;
    int32_t maxElements;
    int32_t numElements;
    int32_t maxChunks;
    int32_t numChunks;
  } arr{};
  if (!SafeCopyBytes(&arr, candidateObjObjectsAddr, sizeof(arr), cache)) return false;
  if (arr.numElements < 10000 || arr.numElements > 10000000) return false;
  if (arr.maxElements < arr.numElements || arr.maxElements > 20000000) return false;
  int32_t expectedChunks = (arr.numElements + 65535) / 65536;
  if (arr.numChunks != expectedChunks || arr.maxChunks < arr.numChunks || arr.maxChunks > 512) return false;
  if (arr.objects < 0x10000) return false;

  uintptr_t chunk0 = 0;
  if (!SafeCopyBytes(&chunk0, arr.objects, sizeof(chunk0), cache)) return false;
  if (chunk0 < 0x10000) return false;

  const uint32_t strides[2] = {24u, 16u};
  for (int si = 0; si < 2; ++si) {
    uint32_t stride = strides[si];
    uintptr_t obj0 = 0;
    uintptr_t obj1 = 0;
    if (!SafeCopyBytes(&obj0, chunk0, sizeof(obj0), cache)) continue;
    if (!SafeCopyBytes(&obj1, chunk0 + stride, sizeof(obj1), cache)) continue;
    if (obj0 < 0x10000 || obj1 < 0x10000) continue;

    uintptr_t cls0 = 0, cls1 = 0;
    uint32_t name0 = 0, name1 = 0, clsName0 = 0, clsName1 = 0;
    if (!SafeCopyBytes(&cls0, obj0 + 0x10, sizeof(cls0), cache)) continue;
    if (!SafeCopyBytes(&name0, obj0 + 0x18, sizeof(name0), cache)) continue;
    if (!SafeCopyBytes(&cls1, obj1 + 0x10, sizeof(cls1), cache)) continue;
    if (!SafeCopyBytes(&name1, obj1 + 0x18, sizeof(name1), cache)) continue;
    if (cls0 < 0x10000 || cls1 < 0x10000) continue;
    if (!SafeCopyBytes(&clsName0, cls0 + 0x18, sizeof(clsName0), cache)) continue;
    if (!SafeCopyBytes(&clsName1, cls1 + 0x18, sizeof(clsName1), cache)) continue;

    char n0[128]{}, n1[128]{}, c0[128]{}, c1[128]{};
    if (!ResolveFNameFromPool(fnamePoolAddr, name0, n0, sizeof(n0), cache)) continue;
    if (!ResolveFNameFromPool(fnamePoolAddr, name1, n1, sizeof(n1), cache)) continue;
    if (!ResolveFNameFromPool(fnamePoolAddr, clsName0, c0, sizeof(c0), cache)) continue;
    if (!ResolveFNameFromPool(fnamePoolAddr, clsName1, c1, sizeof(c1), cache)) continue;

    if (ContainsIgnoreCaseAscii(n0, "CoreUObject") ||
        ContainsIgnoreCaseAscii(c0, "Package") ||
        ContainsIgnoreCaseAscii(c0, "Class")) {
      *outStride = stride;
      *outChunksPtr = arr.objects;
      *outNumElements = arr.numElements;
      return true;
    }
  }
  return false;
}

__declspec(noinline) static void RunReflectionProbeSeh(
    uintptr_t moduleBase,
    const ProbeSection* textSecs,
    size_t textCount,
    const ProbeSection* dataSecs,
    size_t dataCount,
    ProbeStats* stats,
    char* lineBuf,
    size_t lineBufCap,
    size_t* outLineBufUsed) {
  static const char* const kKeywords[] = {
      "Unstuck",    "Revive",   "Respawn",    "Refresh", "Reload",
      "Outfit",     "Skin",     "Costume",    "Fashion", "Wardrobe",
      "Dress",      "Appearance","Avatar",    "Equip",   "Mesh",
      "PakMount",   "MountPak", "UnmountPak",
  };
  static const size_t kKeywordCount = sizeof(kKeywords) / sizeof(kKeywords[0]);

  __try {
    ProbeRegionCache cache{};
    uintptr_t fnamePoolAddr = 0;

    // 1. Signature-free FNamePool discovery: find Blocks[0] pointing to "None" + "ByteProperty"
    for (size_t s = 0; s < dataCount && fnamePoolAddr == 0; ++s) {
      uintptr_t base = dataSecs[s].base;
      size_t size = dataSecs[s].size;
      if (size < 0x20) continue;
      for (size_t off = 0x10; off + sizeof(uintptr_t) <= size; off += sizeof(uintptr_t)) {
        uintptr_t slotAddr = base + off;
        uintptr_t ptr = 0;
        if (!SafeCopyBytes(&ptr, slotAddr, sizeof(ptr), &cache)) {
          off += 0xFF8;
          continue;
        }
        if (ptr < 0x10000 || (ptr & 1) != 0) continue;
        // Fast check for ASCII "None" entry header (len = 4, bIsWide = 0)
        uint16_t hdr0 = 0;
        if (!SafeCopyBytes(&hdr0, ptr, 2, &cache)) continue;
        if ((hdr0 & 1) != 0 || ((hdr0 >> 6) & 0x3FFu) != 4u) continue;
        char first[64]{};
        size_t sz0 = 0;
        if (!ReadFNameEntryAt(ptr, first, sizeof(first), &sz0, &cache)) continue;
        if (std::strcmp(first, "None") != 0) continue;
        char second[64]{};
        size_t sz1 = 0;
        if (!ReadFNameEntryAt(ptr + sz0, second, sizeof(second), &sz1, &cache)) continue;
        if (std::strcmp(second, "ByteProperty") != 0) continue;

        uint32_t curBlock = 0;
        uint32_t curCursor = 0;
        if (!SafeCopyBytes(&curBlock, slotAddr - 8, 4, &cache)) continue;
        if (!SafeCopyBytes(&curCursor, slotAddr - 4, 4, &cache)) continue;
        if (curBlock >= 8192 || curCursor == 0 || curCursor > 0x40000) continue;

        fnamePoolAddr = slotAddr - 0x10;
        break;
      }
    }

    if (fnamePoolAddr == 0) {
      std::snprintf(stats->error, sizeof(stats->error), "Could not locate FNamePool via None+ByteProperty anchor");
      return;
    }
    stats->fnamePoolRva = fnamePoolAddr - moduleBase;

    // 2. Locate GUObjectArray (AOB first, then FChunkedFixedUObjectArray scan)
    uintptr_t objObjectsAddr = 0;
    uint32_t stride = 0;
    uintptr_t chunksPtr = 0;
    int32_t numElements = 0;

    static const uint8_t kObjAob[] = {
        0x48, 0x8B, 0x05, 0x00, 0x00, 0x00, 0x00,
        0x48, 0x8B, 0x0C, 0xC8,
        0x48, 0x8D, 0x04, 0xD1,
    };
    static const uint8_t kObjMask[] = {
        1, 1, 1, 0, 0, 0, 0,
        1, 1, 1, 1,
        1, 1, 1, 1,
    };
    for (size_t s = 0; s < textCount && objObjectsAddr == 0; ++s) {
      uintptr_t base = textSecs[s].base;
      size_t size = textSecs[s].size;
      if (size < sizeof(kObjAob)) continue;
      const uint8_t* code = reinterpret_cast<const uint8_t*>(base);
      size_t limit = size - sizeof(kObjAob);
      for (size_t i = 0; i <= limit; ++i) {
        if (!IsRangeReadable(base + i, sizeof(kObjAob), &cache)) {
          i += 0xFF0;
          continue;
        }
        bool match = true;
        for (size_t j = 0; j < sizeof(kObjAob); ++j) {
          if (kObjMask[j] && code[i + j] != kObjAob[j]) {
            match = false;
            break;
          }
        }
        if (!match) continue;
        int32_t disp = 0;
        std::memcpy(&disp, code + i + 3, sizeof(disp));
        uintptr_t target = base + i + 7 + static_cast<intptr_t>(disp);
        if (ValidateChunkedObjectArray(target, fnamePoolAddr, &stride, &chunksPtr, &numElements, &cache)) {
          objObjectsAddr = target;
          break;
        }
      }
    }

    if (objObjectsAddr == 0) {
      for (size_t s = 0; s < dataCount && objObjectsAddr == 0; ++s) {
        uintptr_t base = dataSecs[s].base;
        size_t size = dataSecs[s].size;
        if (size < 0x20) continue;
        for (size_t off = 0; off + 0x20 <= size; off += sizeof(uintptr_t)) {
          uintptr_t candidate = base + off;
          if (!IsRangeReadable(candidate, 0x20, &cache)) {
            off += 0xFF8;
            continue;
          }
          if (ValidateChunkedObjectArray(candidate, fnamePoolAddr, &stride, &chunksPtr, &numElements, &cache)) {
            objObjectsAddr = candidate;
            break;
          }
        }
      }
    }

    if (objObjectsAddr == 0) {
      std::snprintf(stats->error, sizeof(stats->error), "Located FNamePool, but could not locate GUObjectArray");
      return;
    }

    uintptr_t guObjectArrayAddr = objObjectsAddr - 0x10;
    stats->guObjectArrayRva = guObjectArrayAddr - moduleBase;
    stats->itemStride = stride;
    stats->objectCount = static_cast<uint32_t>(numElements);

    // 3. Walk all objects read-only and collect matching UFunction + PakMount entries
    int32_t numChunks = (numElements + 65535) / 65536;
    char clsName[192];
    char objName[192];
    char outerName[192];
    char line[512];

    for (int32_t c = 0; c < numChunks; ++c) {
      uintptr_t chunkPtr = 0;
      if (!SafeCopyBytes(&chunkPtr, chunksPtr + static_cast<size_t>(c) * sizeof(uintptr_t), sizeof(chunkPtr), &cache)) {
        continue;
      }
      if (chunkPtr < 0x10000) continue;
      int32_t startIdx = c * 65536;
      int32_t count = numElements - startIdx;
      if (count > 65536) count = 65536;

      for (int32_t i = 0; i < count; ++i) {
        uintptr_t itemAddr = chunkPtr + static_cast<size_t>(i) * stride;
        uintptr_t obj = 0;
        if (!SafeCopyBytes(&obj, itemAddr, sizeof(obj), &cache) || obj < 0x10000) continue;

        uintptr_t cls = 0;
        uint32_t nameIdx = 0;
        uintptr_t outer = 0;
        if (!SafeCopyBytes(&cls, obj + 0x10, sizeof(cls), &cache) || cls < 0x10000) continue;
        if (!SafeCopyBytes(&nameIdx, obj + 0x18, sizeof(nameIdx), &cache)) continue;
        if (!SafeCopyBytes(&outer, obj + 0x20, sizeof(outer), &cache)) outer = 0;

        uint32_t clsNameIdx = 0;
        if (!SafeCopyBytes(&clsNameIdx, cls + 0x18, sizeof(clsNameIdx), &cache)) continue;
        if (!ResolveFNameFromPool(fnamePoolAddr, clsNameIdx, clsName, sizeof(clsName), &cache)) continue;

        bool isFunction = (std::strcmp(clsName, "Function") == 0);
        bool isPakMountObj = ContainsIgnoreCaseAscii(clsName, "PakMount");
        if (!isFunction && !isPakMountObj) continue;

        if (!ResolveFNameFromPool(fnamePoolAddr, nameIdx, objName, sizeof(objName), &cache)) continue;
        outerName[0] = '\0';
        if (outer >= 0x10000) {
          uint32_t outerNameIdx = 0;
          if (SafeCopyBytes(&outerNameIdx, outer + 0x18, sizeof(outerNameIdx), &cache)) {
            ResolveFNameFromPool(fnamePoolAddr, outerNameIdx, outerName, sizeof(outerName), &cache);
          }
        }

        if (isFunction) {
          bool matched = false;
          for (size_t k = 0; k < kKeywordCount; ++k) {
            if (ContainsIgnoreCaseAscii(objName, kKeywords[k]) ||
                ContainsIgnoreCaseAscii(outerName, kKeywords[k])) {
              matched = true;
              break;
            }
          }
          if (!matched) continue;
          ++stats->functionMatches;
          if (stats->linesWritten < 6000) {
            int n = std::snprintf(
                line,
                sizeof(line),
                "[FUNC] %s.%s",
                outerName[0] ? outerName : "<root>",
                objName);
            if (n > 0 && AppendProbeLine(lineBuf, lineBufCap, outLineBufUsed, line)) {
              ++stats->linesWritten;
            }
          }
        } else if (isPakMountObj) {
          ++stats->pakMountMatches;
          if (stats->linesWritten < 6000) {
            int n = std::snprintf(
                line,
                sizeof(line),
                "[PAKM] %s %s.%s",
                clsName,
                outerName[0] ? outerName : "<root>",
                objName);
            if (n > 0 && AppendProbeLine(lineBuf, lineBufCap, outLineBufUsed, line)) {
              ++stats->linesWritten;
            }
          }
        }
      }
    }

    stats->ok = true;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    stats->faulted = true;
    stats->ok = false;
    std::snprintf(stats->error, sizeof(stats->error), "SEH exception caught during read-only reflection probe");
  }
}

json RunReflectionProbe() {
  HMODULE hExe = GetModuleHandleW(nullptr);
  if (!hExe) {
    return json{{"ok", false}, {"error", "GetModuleHandleW(nullptr) failed"}};
  }
  uintptr_t baseAddr = reinterpret_cast<uintptr_t>(hExe);
  auto allSecs = GetAllSections(hExe);
  std::vector<ProbeSection> textSecs;
  std::vector<ProbeSection> dataSecs;
  for (const auto& s : allSecs) {
    bool isExec = (s.characteristics & IMAGE_SCN_MEM_EXECUTE) != 0;
    bool isWrite = (s.characteristics & IMAGE_SCN_MEM_WRITE) != 0;
    bool isRead = (s.characteristics & IMAGE_SCN_MEM_READ) != 0;
    if (isExec) {
      textSecs.push_back({s.base, s.size, s.characteristics});
    } else if (isWrite && isRead) {
      dataSecs.push_back({s.base, s.size, s.characteristics});
    }
  }

  constexpr size_t kBufCap = 2 * 1024 * 1024;
  std::vector<char> lineBuf(kBufCap, '\0');
  size_t lineBufUsed = 0;
  ProbeStats stats{};

  RunReflectionProbeSeh(
      baseAddr,
      textSecs.data(),
      textSecs.size(),
      dataSecs.data(),
      dataSecs.size(),
      &stats,
      lineBuf.data(),
      lineBuf.size(),
      &lineBufUsed);

  fs::path probeLogPath = g_win64Dir.empty()
                              ? (g_exePath.parent_path() / L"SilveriumReflection.log")
                              : (g_win64Dir / L"SilveriumReflection.log");
  std::string probeLogUtf8 = WideToUtf8(probeLogPath.wstring());

  if (!stats.ok) {
    LogLine(std::string("[UEProbe] Failed: ") + stats.error);
    return json{
        {"ok", false},
        {"objectCount", stats.objectCount},
        {"functionMatches", stats.functionMatches},
        {"logPath", probeLogUtf8},
        {"error", stats.error},
    };
  }

  std::ofstream out(probeLogPath, std::ios::trunc);
  if (out.is_open()) {
    out << "SilveriumReflection Probe (read-only)\n";
    out << "runtimeVersion=" << kRuntimeVersion << "\n";
    out << "timestamp=" << NowIso8601() << "\n";
    out << "moduleBase=0x" << std::hex << baseAddr << "\n";
    out << "FNamePool_RVA=+0x" << stats.fnamePoolRva << "\n";
    out << "GUObjectArray_RVA=+0x" << stats.guObjectArrayRva << "\n";
    out << std::dec;
    out << "FUObjectItem_Stride=" << stats.itemStride << "\n";
    out << "objectCount=" << stats.objectCount << "\n";
    out << "functionMatches=" << stats.functionMatches << "\n";
    out << "pakMountMatches=" << stats.pakMountMatches << "\n";
    out << "linesWritten=" << stats.linesWritten << "\n";
    out << "---\n";
    if (lineBufUsed > 0) {
      out.write(lineBuf.data(), static_cast<std::streamsize>(lineBufUsed));
    }
  }

  std::ostringstream summary;
  summary << "[UEProbe] FNamePool=+0x" << std::hex << stats.fnamePoolRva
          << " GUObjectArray=+0x" << stats.guObjectArrayRva
          << std::dec << " stride=" << stats.itemStride
          << " objects=" << stats.objectCount
          << " funcMatches=" << stats.functionMatches
          << " pakMountMatches=" << stats.pakMountMatches;
  LogLine(summary.str());

  return json{
      {"ok", true},
      {"objectCount", stats.objectCount},
      {"functionMatches", stats.functionMatches},
      {"logPath", probeLogUtf8},
      {"error", ""},
  };
}

// ============================================================================
// BACKGROUND WORKER & NAMED PIPE SERVER (Runs OUTSIDE DllMain Loader Lock)
// ============================================================================
std::string HandleStudioCommandJson(const std::string& rawLine) {
  try {
    auto cmdObj = json::parse(rawLine);
    std::string cmd = cmdObj.value("cmd", "ping");

    if (cmd == "ping" || cmd == "status") {
      json res = {
          {"ok", true},
          {"runtimeVersion", kRuntimeVersion},
          {"pid", static_cast<uint32_t>(GetCurrentProcessId())},
          {"pakPlatformReady", g_pakPlatformFile.load() != nullptr},
          {"unmountReady", HasUnmountHook()},
          {"mountedPaks", g_mountedPakCount.load()},
          {"hotMountedPaks", g_hotMountedCount.load()},
          {"nextPriority", g_hotReloadOrder.load()},
      };
      return res.dump();
    }

    if (cmd == "mount_hot") {
      std::string pakPathUtf8 = cmdObj.value("pakPath", "");
      if (pakPathUtf8.empty()) {
        return json{{"ok", false}, {"error", "Missing pakPath"}}.dump();
      }
      std::error_code ec;
      fs::path p(Utf8ToWide(pakPathUtf8));
      if (!fs::exists(p, ec)) {
        return json{{"ok", false}, {"error", "Pak file does not exist on disk"}}.dump();
      }
      uint32_t prio = cmdObj.value("priority", 0u);
      if (prio == 0) {
        prio = g_hotReloadOrder.fetch_add(1);
      } else if (prio >= g_hotReloadOrder.load()) {
        g_hotReloadOrder.store(prio + 1);
      }

      std::string err;
      bool ok = DispatchPakOpGameThread(PakOpRequest::Op::Mount, p.wstring(), prio, err);
      return json{
          {"ok", ok},
          {"priority", prio},
          {"pakPath", pakPathUtf8},
          {"error", err},
      }
          .dump();
    }

    if (cmd == "unmount_hot") {
      std::string pakPathUtf8 = cmdObj.value("pakPath", "");
      if (pakPathUtf8.empty()) {
        return json{{"ok", false}, {"error", "Missing pakPath"}}.dump();
      }
      std::string err;
      bool ok = DispatchPakOpGameThread(PakOpRequest::Op::Unmount, Utf8ToWide(pakPathUtf8), 0, err);
      return json{
          {"ok", ok},
          {"pakPath", pakPathUtf8},
          {"error", err},
      }
          .dump();
    }

    if (cmd == "list_mounted") {
      json paksArr = json::array();
      {
        std::lock_guard<std::mutex> lock(g_mountMapMutex);
        for (const auto& kv : g_mountedPaks) {
          paksArr.push_back({
              {"path", WideToUtf8(kv.second.path)},
              {"priority", kv.second.priority},
              {"startup", kv.second.startup},
          });
        }
      }
      return json{{"ok", true}, {"paks", paksArr}}.dump();
    }

    if (cmd == "ue_probe") {
      return RunReflectionProbe().dump();
    }

    if (cmd == "send_key") {
      uint32_t vk = cmdObj.value("vk", 0u);
      uint32_t scan = cmdObj.value("scan", 0u);
      if (vk == 0) {
        return json{{"ok", false}, {"error", "Missing vk code"}}.dump();
      }
      EnsureGameWindowHooked();
      if (!g_gameHwnd || !IsWindow(g_gameHwnd)) {
        return json{{"ok", false}, {"error", "Game window not ready"}}.dump();
      }
      LPARAM downParam = 1 | (static_cast<LPARAM>(scan & 0xFF) << 16);
      LPARAM upParam = downParam | (1LL << 30) | (1LL << 31);
      PostMessageW(g_gameHwnd, WM_KEYDOWN, static_cast<WPARAM>(vk), downParam);
      Sleep(35);
      PostMessageW(g_gameHwnd, WM_KEYUP, static_cast<WPARAM>(vk), upParam);
      return json{{"ok", true}, {"vk", vk}}.dump();
    }

    return json{{"ok", false}, {"error", "Unknown command: " + cmd}}.dump();
  } catch (const std::exception& ex) {
    return json{{"ok", false}, {"error", ex.what()}}.dump();
  }
}

HANDLE CreateStudioPipeInstance(SECURITY_ATTRIBUTES* saPtr) {
  return CreateNamedPipeW(
      kStudioPipeName,
      PIPE_ACCESS_DUPLEX,
      PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT,
      PIPE_UNLIMITED_INSTANCES,
      64 * 1024,
      64 * 1024,
      1000,
      saPtr);
}

void ServeStudioPipeClient(HANDLE hPipe) {
  std::vector<char> buf(64 * 1024);
  DWORD bytesRead = 0;
  if (ReadFile(hPipe, buf.data(), static_cast<DWORD>(buf.size() - 1), &bytesRead, nullptr) && bytesRead > 0) {
    std::string reqStr(buf.data(), bytesRead);
    std::string respStr = HandleStudioCommandJson(reqStr) + "\n";
    DWORD bytesWritten = 0;
    WriteFile(hPipe, respStr.data(), static_cast<DWORD>(respStr.size()), &bytesWritten, nullptr);
    FlushFileBuffers(hPipe);
  }
  DisconnectNamedPipe(hPipe);
  CloseHandle(hPipe);
}

DWORD WINAPI PipeClientThreadProc(LPVOID param) {
  HANDLE hPipe = static_cast<HANDLE>(param);
  ServeStudioPipeClient(hPipe);
  g_activePipeClients.fetch_sub(1);
  return 0;
}

DWORD WINAPI RuntimeWorkerThreadProc(LPVOID) {
  g_appDataRuntimeDir = ResolveAppDataRuntimeDir();
  if (!g_appDataRuntimeDir.empty()) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_fallbackTelemetryPath = g_appDataRuntimeDir / L"SilveriumRuntime.json";
  }

  // Write immediate telemetry so Silverium UI switches to Active instantly
  WriteTelemetry();

  // Compute EXE SHA-256 safely OUTSIDE DllMain Loader Lock
  if (!g_exePath.empty()) {
    std::error_code ec;
    uint64_t sz = fs::file_size(g_exePath, ec);
    std::string sha = ComputeFileSha256(g_exePath);
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      g_exeSize = sz;
      g_exeSha256 = sha;
    }
    LogLine("EXE SHA-256: " + sha + " (" + std::to_string(sz) + " bytes)");
    WriteTelemetry();
  }

  SECURITY_DESCRIPTOR sd{};
  SECURITY_ATTRIBUTES sa{};
  SECURITY_ATTRIBUTES* saPtr = nullptr;
  if (InitializeSecurityDescriptor(&sd, SECURITY_DESCRIPTOR_REVISION) &&
      SetSecurityDescriptorDacl(&sd, TRUE, nullptr, FALSE)) {
    sa.nLength = sizeof(SECURITY_ATTRIBUTES);
    sa.lpSecurityDescriptor = &sd;
    sa.bInheritHandle = FALSE;
    saPtr = &sa;
  }

  LogLine("[StudioPipe] Listening on \\\\.\\pipe\\silverium-studio");
  HANDLE hNextPipe = CreateStudioPipeInstance(saPtr);
  while (!g_shuttingDown.load()) {
    if (hNextPipe == INVALID_HANDLE_VALUE) {
      Sleep(100);
      hNextPipe = CreateStudioPipeInstance(saPtr);
      continue;
    }

    HANDLE hPipe = hNextPipe;
    BOOL connected = ConnectNamedPipe(hPipe, nullptr) ? TRUE : (GetLastError() == ERROR_PIPE_CONNECTED);
    hNextPipe = g_shuttingDown.load() ? INVALID_HANDLE_VALUE : CreateStudioPipeInstance(saPtr);

    if (connected && !g_shuttingDown.load()) {
      if (g_activePipeClients.load() < 8) {
        g_activePipeClients.fetch_add(1);
        HANDLE hClient = CreateThread(nullptr, 0, PipeClientThreadProc, hPipe, 0, nullptr);
        if (hClient) {
          CloseHandle(hClient);
        } else {
          ServeStudioPipeClient(hPipe);
          g_activePipeClients.fetch_sub(1);
        }
      } else {
        ServeStudioPipeClient(hPipe);
      }
    } else {
      CloseHandle(hPipe);
    }
  }
  if (hNextPipe != INVALID_HANDLE_VALUE) {
    CloseHandle(hNextPipe);
  }
  return 0;
}

bool __fastcall Detour_FPakMount(
    void* thisPtr,
    const wchar_t* inPakFilename,
    uint32_t pakOrder,
    const wchar_t* inPath,
    bool bLoadIndex,
    void* outPakListEntry) {
  if (thisPtr) {
    g_pakPlatformFile.store(thisPtr);
  }

  bool res = g_origMount(thisPtr, inPakFilename, pakOrder, inPath, bLoadIndex, outPakListEntry);

  if (!g_mountingStagedPaks.load() && !g_initialModBatchMounted.load() && inPakFilename) {
    std::wstring lower = ToLowerWide(inPakFilename);
    std::replace(lower.begin(), lower.end(), L'\\', L'/');
    if (lower.find(L"pakchunk0") != std::wstring::npos ||
        lower.find(L"silverpalace-windows") != std::wstring::npos ||
        lower.find(L"/content/paks/") != std::wstring::npos) {
      MountStagedSilveriumPaks(thisPtr);
    }
  }

  return res;
}

bool __fastcall Detour_FPakUnmountDelegate(void* thisPtr, const UeFString* inPakFilename) {
  if (thisPtr && !g_pakPlatformFile.load()) {
    g_pakPlatformFile.store(thisPtr);
  }

  const wchar_t* rawPath = ReadUeFStringPtr(inPakFilename);
  if (IsSilveriumProtectedPakPath(rawPath) && !t_intentionalUnmount) {
    g_blockedUnmountCount.fetch_add(1);
    LogLine("[UnmountShield] Blocked unmount sweep for: " + WideToUtf8(rawPath));
    WriteTelemetry();
    return true;
  }

  bool res = g_origUnmountDelegate(thisPtr, inPakFilename);
  if (res && rawPath) {
    EraseMountedPak(rawPath);
  }
  return res;
}

bool __fastcall Detour_FPakUnmountRaw(void* thisPtr, const wchar_t* inPakFilename) {
  if (thisPtr && !g_pakPlatformFile.load()) {
    g_pakPlatformFile.store(thisPtr);
  }

  if (IsSilveriumProtectedPakPath(inPakFilename) && !t_intentionalUnmount) {
    g_blockedUnmountCount.fetch_add(1);
    LogLine("[UnmountShield] Blocked unmount sweep for: " + WideToUtf8(inPakFilename));
    WriteTelemetry();
    return true;
  }

  bool res = g_origUnmountRaw(thisPtr, inPakFilename);
  if (res && inPakFilename) {
    EraseMountedPak(inPakFilename);
  }
  return res;
}

bool __fastcall Detour_AlwaysTrue(void*, void*, void*, void*) {
  return true;
}

void InitializeRuntime(HMODULE hSelf) {
  wchar_t exePathBuf[MAX_PATH * 2]{};
  GetModuleFileNameW(nullptr, exePathBuf, MAX_PATH * 2);
  g_exePath = fs::path(exePathBuf);
  std::wstring exeNameLower = ToLowerWide(g_exePath.filename().wstring());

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

  LogLine(std::string("SilveriumRuntime v") + kRuntimeVersion + " attached to " + WideToUtf8(g_exePath.wstring()));

  HMODULE hExe = GetModuleHandleW(nullptr);
  auto baseAddr = reinterpret_cast<uintptr_t>(hExe);
  auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(baseAddr);
  auto nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(baseAddr + dos->e_lfanew);
  size_t imageSize = nt->OptionalHeader.SizeOfImage;

  auto allSecs = GetAllSections(hExe);
  std::vector<SectionRange> textSecs;
  std::vector<SectionRange> rdataSecs;

  for (const auto& s : allSecs) {
    if ((s.characteristics & IMAGE_SCN_MEM_EXECUTE) != 0) {
      textSecs.push_back(s);
    } else if ((s.characteristics & IMAGE_SCN_MEM_READ) != 0) {
      rdataSecs.push_back(s);
    }
  }

  MH_Initialize();

  bool enableHeuristics = true;
  json patternCfg;
  std::error_code ec;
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

  int cfgSchema = patternCfg.value("schemaVersion", 0);
  if (cfgSchema >= 2 && patternCfg.contains("targets") && patternCfg["targets"].is_array()) {
    for (const auto& t : patternCfg["targets"]) {
      std::string id = t.value("id", "");
      std::string action = t.value("action", "patch");
      intptr_t offset = t.value("offset", 0);
      std::string patchHex = t.value("patchHex", "B0 01 C3");

      uintptr_t hit = 0;
      if (t.contains("patterns") && t["patterns"].is_array()) {
        for (const auto& p : t["patterns"]) {
          if (p.is_string() && !p.get<std::string>().empty()) {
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
          g_mountFuncStart = targetAddr;
          g_matchedTargets.push_back(id);
        }
      } else if (action == "hook_unmount") {
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), &Detour_FPakUnmountRaw, reinterpret_cast<void**>(&g_origUnmountRaw)) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(targetAddr)) == MH_OK) {
          g_unmountHooked = true;
          g_matchedTargets.push_back(id);
        }
      }
    }
  }

#ifdef _M_X64
  if (enableHeuristics) {
    if (!g_fpakPatched) {
      uintptr_t hit = ScanModulesSections(textSecs, kBuiltinFpakPattern);
      if (hit != 0 && ApplyBytesPatch(hit, {0xB0, 0x01, 0xC3})) {
        std::ostringstream msg;
        msg << "[Fallback] Patched FPak chunk signature check at RVA +0x" << std::hex << (hit - baseAddr);
        LogLine(msg.str());
        g_fpakPatched = true;
        g_matchedTargets.push_back("fpak_sig(builtin)");
      }
    }

    if (!g_iostorePatched) {
      uintptr_t hit = ScanModulesSections(textSecs, kBuiltinIoStorePattern);
      if (hit != 0 && ApplyBytesPatch(hit + 10, std::vector<uint8_t>(27, 0x90))) {
        std::ostringstream msg;
        msg << "[Fallback] Patched FIoStore .utoc SHA1 check at RVA +0x" << std::hex << (hit + 10 - baseAddr);
        LogLine(msg.str());
        g_iostorePatched = true;
        g_matchedTargets.push_back("iostore_sig(builtin)");
      }
    }

    if (!g_mountHooked) {
      auto mountXrefs = FindWideStringXrefs(rdataSecs, textSecs, L"Mount Begin Pak=", false);
      for (uintptr_t xr : mountXrefs) {
        auto bounds = LookupFunctionBounds(xr, baseAddr, imageSize);
        if (bounds.start != 0) {
          std::ostringstream mlog;
          mlog << "[XREF] Hooked FPakPlatformFile::Mount at RVA +0x" << std::hex << (bounds.start - baseAddr);
          LogLine(mlog.str());
          if (MH_CreateHook(reinterpret_cast<void*>(bounds.start), &Detour_FPakMount, reinterpret_cast<void**>(&g_origMount)) == MH_OK &&
              MH_EnableHook(reinterpret_cast<void*>(bounds.start)) == MH_OK) {
            g_mountHooked = true;
            g_mountFuncStart = bounds.start;
            g_matchedTargets.push_back("fpak_mount(xref)");
            break;
          }
        }
      }
    }

    if (!g_unmountHooked) {
      auto unmountXrefs = FindWideStringXrefs(rdataSecs, textSecs, L"Unmounting pak file: ", false);
      for (uintptr_t xr : unmountXrefs) {
        auto bounds = LookupFunctionBounds(xr, baseAddr, imageSize);
        if (bounds.start == 0 || bounds.start == g_mountFuncStart) continue;
        if (MH_CreateHook(reinterpret_cast<void*>(bounds.start), &Detour_FPakUnmountDelegate, reinterpret_cast<void**>(&g_origUnmountDelegate)) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(bounds.start)) == MH_OK) {
          std::ostringstream ulog;
          ulog << "[XREF] Hooked FPakPlatformFile::HandleUnmountPakDelegate at RVA +0x" << std::hex << (bounds.start - baseAddr);
          LogLine(ulog.str());
          g_unmountHooked = true;
          g_matchedTargets.push_back("fpak_unmount(xref)");
          break;
        }
      }
    }
  }
#endif

  if (!g_fpakPatched) g_unmatchedTargets.push_back("fpak_sig");
  if (!g_iostorePatched) g_unmatchedTargets.push_back("iostore_sig");
  if (!g_mountHooked) g_unmatchedTargets.push_back("fpak_mount");
  if (!g_unmountHooked) g_unmatchedTargets.push_back("fpak_unmount");

  g_workerThread = CreateThread(nullptr, 0, RuntimeWorkerThreadProc, nullptr, 0, nullptr);
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ulReason, LPVOID lpReserved) {
  if (ulReason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    InitializeRuntime(hModule);
  } else if (ulReason == DLL_PROCESS_DETACH) {
    g_shuttingDown.store(true);
    // When lpReserved != nullptr, the process is terminating; avoid unsafe teardown races
    if (lpReserved == nullptr) {
      if (g_workerThread) {
        CloseHandle(g_workerThread);
        g_workerThread = nullptr;
      }
      WNDPROC origProc = g_origWndProc.load();
      if (g_gameHwnd && origProc && IsWindow(g_gameHwnd)) {
        SetWindowLongPtrW(g_gameHwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(origProc));
      }
      MH_Uninitialize();
    }
  }
  return TRUE;
}