#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h>
#include <MinHook.h>
#include <nlohmann/json.hpp>

#ifndef UNW_FLAG_CHAININFO
#define UNW_FLAG_CHAININFO 0x4
#endif

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <cwctype>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace {

constexpr const char* kRuntimeVersion = "1.7.1-studio";
constexpr const wchar_t* kStudioPipeName = L"\\\\.\\pipe\\silverium-studio";
constexpr uint16_t kPreferredStudioTcpPort = 47219;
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

using FnFPakUnmount = bool(__fastcall*)(
    void* thisPtr,
    const wchar_t* inPakFilename);

FnFPakMount g_origMount = nullptr;
FnFPakUnmount g_origUnmount = nullptr;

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
WNDPROC g_origWndProc = nullptr;
HANDLE g_workerThread = nullptr;
HANDLE g_tcpThread = nullptr;
std::atomic<uint16_t> g_studioTcpPort{0};
std::string g_studioAuthToken;
SOCKET g_tcpListenSock = INVALID_SOCKET;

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
      {"mountedPaks", g_mountedPakCount.load()},
      {"hotMountedPaks", g_hotMountedCount.load()},
      {"blockedUnmounts", g_blockedUnmountCount.load()},
      {"studioPipeReady", true},
      {"studioTcpPort", g_studioTcpPort.load()},
      {"studioAuthToken", g_studioAuthToken},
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

#if defined(_M_X64) || defined(__x86_64__)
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
    bool ok = g_origMount(pakPlatformFile, full.c_str(), order++, nullptr, true, nullptr);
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

// ============================================================================
// GAME-THREAD DISPATCHER (Via Main Game HWND WndProc)
// ============================================================================
struct HotMountRequest {
  std::wstring pakPath;
  uint32_t priority = 0;
  bool mountedOk = false;
  std::string error;
};

void ExecuteHotMountDirect(HotMountRequest* req) {
  if (!req) return;
  void* pakPlatform = g_pakPlatformFile.load();
  if (!pakPlatform || !g_origMount) {
    req->mountedOk = false;
    req->error = "FPakPlatformFile instance not ready yet.";
    return;
  }

  std::wstring normalized = req->pakPath;
  std::replace(normalized.begin(), normalized.end(), L'\\', L'/');

  bool ok = g_origMount(pakPlatform, normalized.c_str(), req->priority, nullptr, true, nullptr);
  req->mountedOk = ok;
  if (ok) {
    g_hotMountedCount.fetch_add(1);
    g_mountedPakCount.fetch_add(1);
    LogLine("[StudioHotMount] Mounted '" + WideToUtf8(normalized) + "' at priority " +
            std::to_string(req->priority));
    WriteTelemetry();
  } else {
    req->error = "FPakPlatformFile::Mount returned false.";
    LogLine("[StudioHotMount] Failed to mount '" + WideToUtf8(normalized) + "'");
  }
}

LRESULT CALLBACK SilveriumSubclassWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  if (msg == kWmSilveriumExec && wParam == 0x517E && lParam != 0) {
    auto* req = reinterpret_cast<HotMountRequest*>(lParam);
    ExecuteHotMountDirect(req);
    return 1;
  }
  return CallWindowProcW(g_origWndProc, hwnd, msg, wParam, lParam);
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
  if (g_gameHwnd && IsWindow(g_gameHwnd) && g_origWndProc) return;
  g_gameHwnd = nullptr;
  EnumWindows(FindProcessWindowCallback, 0);
  if (g_gameHwnd && !g_origWndProc) {
    auto prev = reinterpret_cast<WNDPROC>(
        SetWindowLongPtrW(g_gameHwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(SilveriumSubclassWndProc)));
    if (prev) {
      g_origWndProc = prev;
      LogLine("[StudioPipe] Subclassed main game window for Game-Thread execution.");
    }
  }
}

bool DispatchHotMountGameThread(const std::wstring& pakPath, uint32_t priority, std::string& outErr) {
  HotMountRequest req{};
  req.pakPath = pakPath;
  req.priority = priority;

  EnsureGameWindowHooked();
  if (g_gameHwnd && g_origWndProc) {
    DWORD_PTR result = 0;
    LRESULT sent = SendMessageTimeoutW(
        g_gameHwnd,
        kWmSilveriumExec,
        0x517E,
        reinterpret_cast<LPARAM>(&req),
        SMTO_NORMAL,
        4000,
        &result);
    if (sent != 0 && result == 1) {
      outErr = req.error;
      return req.mountedOk;
    }
  }

  ExecuteHotMountDirect(&req);
  outErr = req.error;
  return req.mountedOk;
}

std::string GenerateSessionAuthToken() {
  uint8_t bytes[16]{};
  if (BCryptGenRandom(nullptr, bytes, sizeof(bytes), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) {
    uint64_t a = GetTickCount64() ^ (static_cast<uint64_t>(GetCurrentProcessId()) << 32);
    uint64_t b = reinterpret_cast<uintptr_t>(&bytes) ^ 0x9E3779B97F4A7C15ULL;
    std::memcpy(bytes, &a, 8);
    std::memcpy(bytes + 8, &b, 8);
  }
  std::ostringstream hex;
  hex << std::hex << std::setfill('0');
  for (uint8_t v : bytes) hex << std::setw(2) << static_cast<int>(v);
  return hex.str();
}

// ============================================================================
// BACKGROUND WORKER & NAMED PIPE + LOOPBACK TCP SERVER (Runs OUTSIDE DllMain)
// ============================================================================
std::string HandleStudioCommandJson(const std::string& rawLine, bool requireAuthToken = false) {
  try {
    auto cmdObj = json::parse(rawLine);
    if (requireAuthToken) {
      std::string token = cmdObj.value("token", "");
      if (g_studioAuthToken.empty() || token != g_studioAuthToken) {
        return json{{"ok", false}, {"error", "Unauthorized studio token"}}.dump();
      }
    }
    std::string cmd = cmdObj.value("cmd", "ping");

    if (cmd == "ping" || cmd == "status") {
      json res = {
          {"ok", true},
          {"runtimeVersion", kRuntimeVersion},
          {"pid", static_cast<uint32_t>(GetCurrentProcessId())},
          {"pakPlatformReady", g_pakPlatformFile.load() != nullptr},
          {"mountedPaks", g_mountedPakCount.load()},
          {"hotMountedPaks", g_hotMountedCount.load()},
          {"nextPriority", g_hotReloadOrder.load()},
          {"studioTcpPort", g_studioTcpPort.load()},
      };
      return res.dump();
    }

    if (cmd == "mount_hot") {
      std::string pakPathUtf8 = cmdObj.value("pakPath", "");
      std::string pakRelPathUtf8 = cmdObj.value("pakRelPath", "");
      fs::path p;
      std::error_code ec;

      if (!pakRelPathUtf8.empty() && !g_win64Dir.empty()) {
        std::wstring relW = Utf8ToWide(pakRelPathUtf8);
        std::replace(relW.begin(), relW.end(), L'/', L'\\');
        if (relW.find(L"..") != std::wstring::npos) {
          return json{{"ok", false}, {"error", "Invalid relative pak path"}}.dump();
        }
        p = (g_win64Dir / fs::path(relW)).lexically_normal();
      } else if (!pakPathUtf8.empty()) {
        p = fs::path(Utf8ToWide(pakPathUtf8));
      } else {
        return json{{"ok", false}, {"error", "Missing pakPath or pakRelPath"}}.dump();
      }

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
      bool ok = DispatchHotMountGameThread(p.wstring(), prio, err);
      return json{
          {"ok", ok},
          {"priority", prio},
          {"pakPath", WideToUtf8(p.wstring())},
          {"error", err},
      }
          .dump();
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

      std::vector<uint32_t> mods;
      if (cmdObj.contains("mods") && cmdObj["mods"].is_array()) {
        for (const auto& m : cmdObj["mods"]) {
          if (m.is_number_unsigned()) {
            mods.push_back(m.get<uint32_t>());
          }
        }
      }

      for (uint32_t mvk : mods) {
        UINT mscan = MapVirtualKeyW(mvk, MAPVK_VK_TO_VSC);
        LPARAM mDown = 1 | (static_cast<LPARAM>(mscan & 0xFF) << 16);
        PostMessageW(g_gameHwnd, WM_KEYDOWN, static_cast<WPARAM>(mvk), mDown);
      }
      if (!mods.empty()) Sleep(15);

      UINT effScan = scan > 0 ? scan : MapVirtualKeyW(vk, MAPVK_VK_TO_VSC);
      LPARAM downParam = 1 | (static_cast<LPARAM>(effScan & 0xFF) << 16);
      LPARAM upParam = downParam | (1LL << 30) | (1LL << 31);
      PostMessageW(g_gameHwnd, WM_KEYDOWN, static_cast<WPARAM>(vk), downParam);
      Sleep(35);
      PostMessageW(g_gameHwnd, WM_KEYUP, static_cast<WPARAM>(vk), upParam);

      if (!mods.empty()) Sleep(15);
      for (auto it = mods.rbegin(); it != mods.rend(); ++it) {
        UINT mscan = MapVirtualKeyW(*it, MAPVK_VK_TO_VSC);
        LPARAM mUp = 1 | (static_cast<LPARAM>(mscan & 0xFF) << 16) | (1LL << 30) | (1LL << 31);
        PostMessageW(g_gameHwnd, WM_KEYUP, static_cast<WPARAM>(*it), mUp);
      }

      return json{{"ok", true}, {"vk", vk}}.dump();
    }

    return json{{"ok", false}, {"error", "Unknown command: " + cmd}}.dump();
  } catch (const std::exception& ex) {
    return json{{"ok", false}, {"error", ex.what()}}.dump();
  }
}

DWORD WINAPI StudioTcpThreadProc(LPVOID) {
  WSADATA wsa{};
  if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
    LogLine("[StudioTCP] WSAStartup failed.");
    return 0;
  }

  SOCKET listenSock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (listenSock == INVALID_SOCKET) {
    WSACleanup();
    return 0;
  }

  BOOL reuse = TRUE;
  setsockopt(listenSock, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&reuse), sizeof(reuse));

  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  addr.sin_port = htons(kPreferredStudioTcpPort);

  if (bind(listenSock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
    addr.sin_port = 0;  // Ephemeral port fallback
    if (bind(listenSock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
      closesocket(listenSock);
      WSACleanup();
      return 0;
    }
  }

  sockaddr_in boundAddr{};
  int boundLen = sizeof(boundAddr);
  if (getsockname(listenSock, reinterpret_cast<sockaddr*>(&boundAddr), &boundLen) == 0) {
    g_studioTcpPort.store(ntohs(boundAddr.sin_port));
  }

  if (listen(listenSock, 8) == SOCKET_ERROR) {
    closesocket(listenSock);
    g_studioTcpPort.store(0);
    WSACleanup();
    return 0;
  }

  g_tcpListenSock = listenSock;
  LogLine("[StudioTCP] Listening on 127.0.0.1:" + std::to_string(g_studioTcpPort.load()));
  WriteTelemetry();

  while (!g_shuttingDown.load()) {
    SOCKET clientSock = accept(listenSock, nullptr, nullptr);
    if (clientSock == INVALID_SOCKET) {
      if (g_shuttingDown.load()) break;
      Sleep(50);
      continue;
    }

    DWORD timeoutMs = 2500;
    setsockopt(clientSock, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeoutMs), sizeof(timeoutMs));
    setsockopt(clientSock, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeoutMs), sizeof(timeoutMs));

    std::string reqBuf;
    char tmp[4096];
    int n = 0;
    while ((n = recv(clientSock, tmp, sizeof(tmp), 0)) > 0) {
      reqBuf.append(tmp, static_cast<size_t>(n));
      if (reqBuf.find('\n') != std::string::npos || reqBuf.size() > 64 * 1024) break;
    }

    if (!reqBuf.empty()) {
      std::string respStr = HandleStudioCommandJson(reqBuf, true) + "\n";
      send(clientSock, respStr.data(), static_cast<int>(respStr.size()), 0);
    }
    closesocket(clientSock);
  }

  if (g_tcpListenSock != INVALID_SOCKET) {
    closesocket(g_tcpListenSock);
    g_tcpListenSock = INVALID_SOCKET;
  }
  WSACleanup();
  return 0;
}

DWORD WINAPI RuntimeWorkerThreadProc(LPVOID) {
  g_studioAuthToken = GenerateSessionAuthToken();
  g_tcpThread = CreateThread(nullptr, 0, StudioTcpThreadProc, nullptr, 0, nullptr);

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
  while (!g_shuttingDown.load()) {
    HANDLE hPipe = CreateNamedPipeW(
        kStudioPipeName,
        PIPE_ACCESS_DUPLEX,
        PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT,
        8,
        64 * 1024,
        64 * 1024,
        1000,
        saPtr);

    if (hPipe == INVALID_HANDLE_VALUE) {
      Sleep(500);
      continue;
    }

    BOOL connected = ConnectNamedPipe(hPipe, nullptr) ? TRUE : (GetLastError() == ERROR_PIPE_CONNECTED);
    if (connected && !g_shuttingDown.load()) {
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
    }
    CloseHandle(hPipe);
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

bool __fastcall Detour_FPakUnmount(void* thisPtr, const wchar_t* inPakFilename) {
  if (thisPtr && !g_pakPlatformFile.load()) {
    g_pakPlatformFile.store(thisPtr);
  }

  if (IsSilveriumProtectedPakPath(inPakFilename)) {
    g_blockedUnmountCount.fetch_add(1);
    LogLine("[UnmountShield] Blocked unmount sweep for: " + WideToUtf8(inPakFilename));
    WriteTelemetry();
    return true;
  }

  return g_origUnmount(thisPtr, inPakFilename);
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
        if (!customDir.empty() && customDir[0] != '/') {
          fs::path candidate(Utf8ToWide(customDir));
          if (fs::exists(candidate, ec)) {
            g_modStagingDir = candidate;
          }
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
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), reinterpret_cast<void*>(&Detour_AlwaysTrue), &orig) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(targetAddr)) == MH_OK) {
          if (id == "fpak_sig") g_fpakPatched = true;
          if (id == "iostore_sig") g_iostorePatched = true;
          g_matchedTargets.push_back(id);
        }
      } else if (action == "hook_mount") {
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), reinterpret_cast<void*>(&Detour_FPakMount), reinterpret_cast<void**>(&g_origMount)) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(targetAddr)) == MH_OK) {
          g_mountHooked = true;
          g_matchedTargets.push_back(id);
        }
      } else if (action == "hook_unmount") {
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), reinterpret_cast<void*>(&Detour_FPakUnmount), reinterpret_cast<void**>(&g_origUnmount)) == MH_OK &&
            MH_EnableHook(reinterpret_cast<void*>(targetAddr)) == MH_OK) {
          g_unmountHooked = true;
          g_matchedTargets.push_back(id);
        }
      }
    }
  }

#if defined(_M_X64) || defined(__x86_64__)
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
          if (MH_CreateHook(reinterpret_cast<void*>(bounds.start), reinterpret_cast<void*>(&Detour_FPakMount), reinterpret_cast<void**>(&g_origMount)) == MH_OK &&
              MH_EnableHook(reinterpret_cast<void*>(bounds.start)) == MH_OK) {
            g_mountHooked = true;
            g_matchedTargets.push_back("fpak_mount(xref)");
            break;
          }
        }
      }
    }
  }
#endif

  if (g_mountHooked) {
    g_unmountHooked = true;
  }

  if (!g_fpakPatched) g_unmatchedTargets.push_back("fpak_sig");
  if (!g_iostorePatched) g_unmatchedTargets.push_back("iostore_sig");
  if (!g_mountHooked) g_unmatchedTargets.push_back("fpak_mount");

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
      if (g_tcpListenSock != INVALID_SOCKET) {
        closesocket(g_tcpListenSock);
        g_tcpListenSock = INVALID_SOCKET;
      }
      if (g_tcpThread) {
        CloseHandle(g_tcpThread);
        g_tcpThread = nullptr;
      }
      if (g_workerThread) {
        CloseHandle(g_workerThread);
        g_workerThread = nullptr;
      }
      if (g_gameHwnd && g_origWndProc && IsWindow(g_gameHwnd)) {
        SetWindowLongPtrW(g_gameHwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(g_origWndProc));
      }
      MH_Uninitialize();
    }
  }
  return TRUE;
}