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
#include <unordered_map>
#include <vector>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace {

constexpr const char* kRuntimeVersion = "2.4.0-studio";
constexpr const wchar_t* kStudioPipeName = L"\\\\.\\pipe\\silverium-studio";
constexpr uint16_t kPreferredStudioTcpPort = 47219;
constexpr UINT kWmSilveriumExec = WM_APP + 0x517;
constexpr UINT_PTR kSilveriumLateCheckTimerId = 0x517F;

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
HANDLE g_tcpThread = nullptr;
std::atomic<uint16_t> g_studioTcpPort{0};
std::string g_studioAuthToken;
SOCKET g_tcpListenSock = INVALID_SOCKET;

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
  std::vector<uint64_t> packageIds;
};

std::mutex g_mountMapMutex;
std::map<std::wstring, MountedPakInfo> g_mountedPaks;
std::mutex g_pendingRefreshMutex;
std::set<uint64_t> g_pendingRefreshPkgIds;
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

void RecordMountedPak(
    const std::wstring& normalizedPath,
    uint32_t priority,
    bool startup,
    const std::vector<uint64_t>& packageIds) {
  std::lock_guard<std::mutex> lock(g_mountMapMutex);
  std::wstring key = NormalizePakKey(normalizedPath);
  g_mountedPaks[key] = MountedPakInfo{normalizedPath, priority, startup, packageIds};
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

// ============================================================================
// UE5 FPackageId (CityHash64 of lowercase UTF-16) & Container ID Extractor
// ============================================================================
namespace UeCityHash {
constexpr uint64_t k0 = 0xc3a5c85c97cb3127ULL;
constexpr uint64_t k1 = 0xb492b66fbe98f273ULL;
constexpr uint64_t k2 = 0x9ae16a3b2f90404fULL;

inline uint64_t Fetch64(const uint8_t* p) {
  uint64_t v = 0;
  std::memcpy(&v, p, sizeof(v));
  return v;
}

inline uint32_t Fetch32(const uint8_t* p) {
  uint32_t v = 0;
  std::memcpy(&v, p, sizeof(v));
  return v;
}

inline uint64_t Swap64(uint64_t x) {
  return ((x & 0x00000000000000FFULL) << 56) | ((x & 0x000000000000FF00ULL) << 40) |
         ((x & 0x0000000000FF0000ULL) << 24) | ((x & 0x00000000FF000000ULL) << 8) |
         ((x & 0x000000FF00000000ULL) >> 8) | ((x & 0x0000FF0000000000ULL) >> 24) |
         ((x & 0x00FF000000000000ULL) >> 40) | ((x & 0xFF00000000000000ULL) >> 56);
}

inline uint64_t Rotate(uint64_t val, int shift) {
  return shift == 0 ? val : ((val >> shift) | (val << (64 - shift)));
}

inline uint64_t ShiftMix(uint64_t val) {
  return val ^ (val >> 47);
}

inline uint64_t Hash128to64(uint64_t low, uint64_t high) {
  constexpr uint64_t kMul = 0x9ddfea08eb382d69ULL;
  uint64_t a = (low ^ high) * kMul;
  a ^= (a >> 47);
  uint64_t b = (high ^ a) * kMul;
  b ^= (b >> 47);
  b *= kMul;
  return b;
}

inline uint64_t HashLen16(uint64_t u, uint64_t v) {
  return Hash128to64(u, v);
}

inline uint64_t HashLen16Mul(uint64_t u, uint64_t v, uint64_t mul) {
  uint64_t a = (u ^ v) * mul;
  a ^= (a >> 47);
  uint64_t b = (v ^ a) * mul;
  b ^= (b >> 47);
  b *= mul;
  return b;
}

inline uint64_t HashLen0to16(const uint8_t* s, size_t len) {
  if (len >= 8) {
    uint64_t mul = k2 + len * 2;
    uint64_t a = Fetch64(s) + k2;
    uint64_t b = Fetch64(s + len - 8);
    uint64_t c = Rotate(b, 37) * mul + a;
    uint64_t d = (Rotate(a, 25) + b) * mul;
    return HashLen16Mul(c, d, mul);
  }
  if (len >= 4) {
    uint64_t mul = k2 + len * 2;
    uint64_t a = Fetch32(s);
    return HashLen16Mul(len + (a << 3), Fetch32(s + len - 4), mul);
  }
  if (len > 0) {
    uint8_t a = s[0];
    uint8_t b = s[len >> 1];
    uint8_t c = s[len - 1];
    uint32_t y = static_cast<uint32_t>(a) + (static_cast<uint32_t>(b) << 8);
    uint32_t z = static_cast<uint32_t>(len) + (static_cast<uint32_t>(c) << 2);
    return ShiftMix(static_cast<uint64_t>(y) * k2 ^ static_cast<uint64_t>(z) * k0) * k2;
  }
  return k2;
}

inline uint64_t HashLen17to32(const uint8_t* s, size_t len) {
  uint64_t mul = k2 + len * 2;
  uint64_t a = Fetch64(s) * k1;
  uint64_t b = Fetch64(s + 8);
  uint64_t c = Fetch64(s + len - 8) * mul;
  uint64_t d = Fetch64(s + len - 16) * k2;
  return HashLen16Mul(Rotate(a + b, 43) + Rotate(c, 30) + d, a + Rotate(b + k2, 18) + c, mul);
}

inline uint64_t HashLen33to64(const uint8_t* s, size_t len) {
  uint64_t mul = k2 + len * 2;
  uint64_t a = Fetch64(s) * k2;
  uint64_t b = Fetch64(s + 8);
  uint64_t c = Fetch64(s + len - 24);
  uint64_t d = Fetch64(s + len - 32);
  uint64_t e = Fetch64(s + 16) * k2;
  uint64_t f = Fetch64(s + 24) * 9;
  uint64_t g = Fetch64(s + len - 8);
  uint64_t h = Fetch64(s + len - 16) * mul;
  uint64_t u = Rotate(a + g, 43) + (Rotate(b, 30) + c) * 9;
  uint64_t v = ((a + g) ^ d) + f + 1;
  uint64_t w = Swap64((u + v) * mul) + h;
  uint64_t x = Rotate(e + f, 42) + c;
  uint64_t y = (Swap64((v + w) * mul) + g) * mul;
  uint64_t z = e + f + c;
  a = Swap64((x + z) * mul + y) + b;
  b = ShiftMix((z + a) * mul + d + h) * mul;
  return b + x;
}

inline void WeakHashLen32WithSeeds(
    const uint8_t* s,
    uint64_t a,
    uint64_t b,
    uint64_t& out0,
    uint64_t& out1) {
  uint64_t w = Fetch64(s);
  uint64_t x = Fetch64(s + 8);
  uint64_t y = Fetch64(s + 16);
  uint64_t z = Fetch64(s + 24);
  a += w;
  b = Rotate(b + a + z, 21);
  uint64_t c = a;
  a += x + y;
  b += Rotate(a, 44);
  out0 = a + z;
  out1 = b + c;
}

uint64_t CityHash64(const uint8_t* s, size_t len) {
  if (len <= 32) {
    return len <= 16 ? HashLen0to16(s, len) : HashLen17to32(s, len);
  }
  if (len <= 64) {
    return HashLen33to64(s, len);
  }
  uint64_t x = Fetch64(s + len - 40);
  uint64_t y = Fetch64(s + len - 16) + Fetch64(s + len - 56);
  uint64_t z = HashLen16(Fetch64(s + len - 48) + len, Fetch64(s + len - 24));
  uint64_t v0 = 0, v1 = 0, w0 = 0, w1 = 0;
  WeakHashLen32WithSeeds(s + len - 64, len, z, v0, v1);
  WeakHashLen32WithSeeds(s + len - 32, y + k1, x, w0, w1);
  x = x * k1 + Fetch64(s);
  size_t pos = 0;
  len = (len - 1) & ~static_cast<size_t>(63);
  do {
    x = Rotate(x + y + v0 + Fetch64(s + pos + 8), 37) * k1;
    y = Rotate(y + v1 + Fetch64(s + pos + 48), 42) * k1;
    x ^= w1;
    y += v0 + Fetch64(s + pos + 40);
    z = Rotate(z + w0, 33) * k1;
    WeakHashLen32WithSeeds(s + pos, v1 * k1, x + w0, v0, v1);
    WeakHashLen32WithSeeds(s + pos + 32, z + w1, y + Fetch64(s + pos + 16), w0, w1);
    std::swap(z, x);
    pos += 64;
    len -= 64;
  } while (len != 0);
  return HashLen16(HashLen16(v0, w0) + ShiftMix(y) * k1 + z, HashLen16(v1, w1) + x);
}
}  // namespace UeCityHash

uint64_t ComputeUePackageId(const std::wstring& packagePath) {
  std::wstring lower = packagePath;
  for (wchar_t& c : lower) {
    if (c >= L'A' && c <= L'Z') {
      c = static_cast<wchar_t>(c + (L'a' - L'A'));
    }
  }
  return UeCityHash::CityHash64(
      reinterpret_cast<const uint8_t*>(lower.data()),
      lower.size() * sizeof(wchar_t));
}

bool IsUeAssetPathChar(char c) {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
         c == '_' || c == '/' || c == '-';
}

void ScanAsciiBufferForUAssetPkgIds(const char* buf, size_t len, std::set<uint64_t>& outIds) {
  static const char kSuffix[] = ".uasset";
  constexpr size_t kSuffixLen = 7;
  if (!buf || len <= kSuffixLen) return;

  for (size_t i = 0; i + kSuffixLen <= len; ++i) {
    bool isExt = true;
    for (size_t j = 0; j < kSuffixLen; ++j) {
      char c = buf[i + j];
      if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + ('a' - 'A'));
      if (c != kSuffix[j]) {
        isExt = false;
        break;
      }
    }
    if (!isExt) continue;

    size_t start = i;
    while (start > 0 && IsUeAssetPathChar(buf[start - 1])) {
      --start;
    }
    if (start >= i) continue;

    std::string raw(buf + start, i - start);
    std::string low = raw;
    for (char& c : low) {
      if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + ('a' - 'A'));
    }

    std::string subPath;
    size_t pos = low.find("silverpalace/content/");
    if (pos != std::string::npos) {
      subPath = raw.substr(pos + 21);
    } else if ((pos = low.find("/game/")) != std::string::npos) {
      subPath = raw.substr(pos + 6);
    } else if ((pos = low.find("content/")) != std::string::npos) {
      subPath = raw.substr(pos + 8);
    }

    if (!subPath.empty()) {
      std::string longPkg = "/Game/" + subPath;
      uint64_t pkgId = ComputeUePackageId(Utf8ToWide(longPkg));
      if (pkgId != 0) outIds.insert(pkgId);
    }
  }
}

std::vector<uint64_t> ExtractModPackageIds(const std::wstring& pakPath) {
  std::set<uint64_t> idSet;
  std::error_code ec;

  // 1. Sibling .utoc FIoChunkId table (authoritative for IoStore mods)
  fs::path utocPath(pakPath);
  utocPath.replace_extension(L".utoc");
  if (fs::exists(utocPath, ec) && fs::is_regular_file(utocPath, ec)) {
    std::ifstream in(utocPath, std::ios::binary | std::ios::ate);
    if (in.is_open()) {
      std::streamsize sz = in.tellg();
      if (sz >= 144 && sz <= 64 * 1024 * 1024) {
        in.seekg(0, std::ios::beg);
        std::vector<uint8_t> bytes(static_cast<size_t>(sz));
        if (in.read(reinterpret_cast<char*>(bytes.data()), sz)) {
          static const char kTocMagic[16] = {
              '-', '=', '=', '-', '-', '=', '=', '-', '-', '=', '=', '-', '-', '=', '=', '-'};
          if (std::memcmp(bytes.data(), kTocMagic, 16) == 0) {
            uint32_t hdrSize = 0;
            uint32_t entryCount = 0;
            std::memcpy(&hdrSize, bytes.data() + 0x14, sizeof(hdrSize));
            std::memcpy(&entryCount, bytes.data() + 0x18, sizeof(entryCount));
            if (hdrSize >= 144 &&
                static_cast<uint64_t>(hdrSize) + static_cast<uint64_t>(entryCount) * 12ULL <=
                    bytes.size()) {
              for (uint32_t i = 0; i < entryCount; ++i) {
                size_t entryOff = static_cast<size_t>(hdrSize) + static_cast<size_t>(i) * 12;
                uint64_t id = 0;
                std::memcpy(&id, bytes.data() + entryOff, sizeof(id));
                uint8_t chunkType = bytes[entryOff + 11];
                if (id != 0 && chunkType != 6) {
                  idSet.insert(id);
                }
              }
            }
          }
        }
      }
    }
  }

  // 2. Pure .pak fallback (scan head 256 KB + tail 1 MB for .uasset paths)
  if (idSet.empty() && fs::exists(pakPath, ec) && fs::is_regular_file(pakPath, ec)) {
    std::ifstream in(fs::path(pakPath), std::ios::binary | std::ios::ate);
    if (in.is_open()) {
      std::streamsize sz = in.tellg();
      if (sz > 512) {
        size_t headLen = static_cast<size_t>(std::min<std::streamsize>(sz, 256 * 1024));
        std::vector<char> head(headLen);
        in.seekg(0, std::ios::beg);
        if (in.read(head.data(), static_cast<std::streamsize>(headLen))) {
          ScanAsciiBufferForUAssetPkgIds(head.data(), headLen, idSet);
        }
        if (sz > static_cast<std::streamsize>(headLen)) {
          size_t tailLen = static_cast<size_t>(
              std::min<std::streamsize>(sz - static_cast<std::streamsize>(headLen), 1024 * 1024));
          std::vector<char> tail(tailLen);
          in.seekg(sz - static_cast<std::streamsize>(tailLen), std::ios::beg);
          if (in.read(tail.data(), static_cast<std::streamsize>(tailLen))) {
            ScanAsciiBufferForUAssetPkgIds(tail.data(), tailLen, idSet);
          }
        }
      }
    }
  }

  return std::vector<uint64_t>(idSet.begin(), idSet.end());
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

struct ProbeRegionSlot {
  uintptr_t base = 0;
  uintptr_t end = 0;
  bool readable = false;
};

struct ProbeRegionCache {
  ProbeRegionSlot last{};
  ProbeRegionSlot slots[512]{};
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

static bool IsWritableProtect(DWORD protect) {
  if (protect & (PAGE_GUARD | PAGE_NOACCESS)) return false;
  DWORD baseProt = protect & 0xFF;
  return baseProt == PAGE_READWRITE ||
         baseProt == PAGE_WRITECOPY ||
         baseProt == PAGE_EXECUTE_READWRITE ||
         baseProt == PAGE_EXECUTE_WRITECOPY;
}

static bool IsRangeReadable(uintptr_t addr, size_t len, ProbeRegionCache* cache) {
  if (addr < 0x10000 || len == 0) return false;
  uintptr_t endAddr = addr + len;
  if (endAddr < addr) return false;

  uintptr_t cur = addr;
  while (cur < endAddr) {
    if (cache) {
      if (cur >= cache->last.base && cur < cache->last.end) {
        if (!cache->last.readable) return false;
        cur = cache->last.end;
        continue;
      }
      size_t idx = static_cast<size_t>(((cur >> 16) * 11400714819323198485ULL) >> 55) & 511u;
      bool cacheHit = false;
      for (size_t p = 0; p < 4; ++p) {
        const ProbeRegionSlot& s = cache->slots[(idx + p) & 511u];
        if (cur >= s.base && cur < s.end) {
          cache->last = s;
          if (!s.readable) return false;
          cur = s.end;
          cacheHit = true;
          break;
        }
      }
      if (cacheHit) continue;
    }
    MEMORY_BASIC_INFORMATION mbi{};
    if (VirtualQuery(reinterpret_cast<const void*>(cur), &mbi, sizeof(mbi)) == 0) {
      return false;
    }
    uintptr_t regBase = reinterpret_cast<uintptr_t>(mbi.BaseAddress);
    uintptr_t regEnd = regBase + mbi.RegionSize;
    bool ok = (mbi.State == MEM_COMMIT) && IsReadableProtect(mbi.Protect);
    if (cache) {
      ProbeRegionSlot slot{regBase, regEnd, ok};
      cache->last = slot;
      size_t idx = static_cast<size_t>(((cur >> 16) * 11400714819323198485ULL) >> 55) & 511u;
      bool stored = false;
      for (size_t p = 0; p < 4; ++p) {
        ProbeRegionSlot& dst = cache->slots[(idx + p) & 511u];
        if (dst.end == 0 || dst.base == regBase) {
          dst = slot;
          stored = true;
          break;
        }
      }
      if (!stored) {
        cache->slots[(idx + ((cur >> 12) & 3u)) & 511u] = slot;
      }
    }
    if (!ok) return false;
    if (regEnd <= cur) return false;
    cur = regEnd;
  }
  return true;
}

static bool IsRangeWritable(uintptr_t addr, size_t len) {
  if (addr < 0x10000 || len == 0) return false;
  uintptr_t endAddr = addr + len;
  if (endAddr < addr) return false;

  uintptr_t cur = addr;
  while (cur < endAddr) {
    MEMORY_BASIC_INFORMATION mbi{};
    if (VirtualQuery(reinterpret_cast<const void*>(cur), &mbi, sizeof(mbi)) == 0) {
      return false;
    }
    uintptr_t regBase = reinterpret_cast<uintptr_t>(mbi.BaseAddress);
    uintptr_t regEnd = regBase + mbi.RegionSize;
    if (mbi.State != MEM_COMMIT || !IsWritableProtect(mbi.Protect)) return false;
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

template <typename Fn>
static void ForEachReadableRegionInSection(const SectionRange& sec, Fn&& cb) {
  uintptr_t cur = sec.base;
  uintptr_t secEnd = sec.base + sec.size;
  if (secEnd <= cur) return;
  while (cur < secEnd) {
    MEMORY_BASIC_INFORMATION mbi{};
    if (VirtualQuery(reinterpret_cast<const void*>(cur), &mbi, sizeof(mbi)) == 0) break;
    uintptr_t regBase = reinterpret_cast<uintptr_t>(mbi.BaseAddress);
    uintptr_t regEnd = regBase + mbi.RegionSize;
    if (regEnd <= cur) break;
    uintptr_t sliceStart = std::max(cur, regBase);
    uintptr_t sliceEnd = std::min(secEnd, regEnd);
    if (mbi.State == MEM_COMMIT && IsReadableProtect(mbi.Protect) && sliceEnd > sliceStart) {
      cb(sliceStart, sliceEnd - sliceStart);
    }
    cur = regEnd;
  }
}

std::vector<uintptr_t> FindWideStringXrefs(
    const std::vector<SectionRange>& rdataSecs,
    const std::vector<SectionRange>& textSecs,
    const std::wstring& needle,
    bool requireNullTerminator,
    bool includePointerRecords = true,
    const std::vector<SectionRange>* extraRecordSecs = nullptr) {
  std::vector<uintptr_t> xrefs;
  const size_t charCount = needle.size() + (requireNullTerminator ? 1 : 0);
  const size_t byteLen = charCount * sizeof(wchar_t);
  if (byteLen == 0 || needle.empty()) return xrefs;

  const uint16_t firstChar = static_cast<uint16_t>(needle[0]);
  const size_t lastIdx = needle.size() - 1;
  const uint16_t lastChar = static_cast<uint16_t>(needle[lastIdx]);

  std::set<uintptr_t> strHits;
  for (const auto& r : rdataSecs) {
    if (r.size < byteLen) continue;
    ForEachReadableRegionInSection(r, [&](uintptr_t regStart, size_t regSize) {
      if (regSize < byteLen) return;
      const auto* bytes = reinterpret_cast<const uint8_t*>(regStart);
      for (size_t i = 0; i + byteLen <= regSize; i += 2) {
        if (*reinterpret_cast<const uint16_t*>(bytes + i) != firstChar) continue;
        if (*reinterpret_cast<const uint16_t*>(bytes + i + lastIdx * 2) != lastChar) continue;
        if (std::memcmp(bytes + i, needle.c_str(), byteLen) == 0) {
          if (requireNullTerminator && i >= 2) {
            uint16_t prev = *reinterpret_cast<const uint16_t*>(bytes + i - 2);
            if ((prev >= '0' && prev <= '9') || (prev >= 'A' && prev <= 'Z') ||
                (prev >= 'a' && prev <= 'z') || prev == '_') {
              continue;
            }
          }
          strHits.insert(regStart + i);
        }
      }
    });
  }
  if (strHits.empty()) return xrefs;

  std::set<uintptr_t> targetAddrs = strHits;
  if (includePointerRecords) {
    auto scanRecords = [&](const std::vector<SectionRange>& secs) {
      for (const auto& s : secs) {
        if (s.size < sizeof(uintptr_t)) continue;
        ForEachReadableRegionInSection(s, [&](uintptr_t regStart, size_t regSize) {
          if (regSize < sizeof(uintptr_t)) return;
          uintptr_t aligned = (regStart + (sizeof(uintptr_t) - 1)) & ~(sizeof(uintptr_t) - 1);
          if (aligned >= regStart + regSize) return;
          size_t rem = (regStart + regSize) - aligned;
          const auto* ptrs = reinterpret_cast<const uintptr_t*>(aligned);
          size_t count = rem / sizeof(uintptr_t);
          for (size_t k = 0; k < count; ++k) {
            if (strHits.count(ptrs[k]) > 0) {
              targetAddrs.insert(aligned + k * sizeof(uintptr_t));
            }
          }
        });
      }
    };
    scanRecords(rdataSecs);
    if (extraRecordSecs) {
      scanRecords(*extraRecordSecs);
    }
  }

  for (const auto& t : textSecs) {
    if (t.size < 7) continue;
    ForEachReadableRegionInSection(t, [&](uintptr_t regStart, size_t regSize) {
      if (regSize < 7) return;
      const auto* start = reinterpret_cast<const uint8_t*>(regStart);
      const auto* end = start + regSize;
      const uint8_t* cur = start + 1;
      while (cur + 6 <= end) {
        const auto* hit = static_cast<const uint8_t*>(
            std::memchr(cur, 0x8D, static_cast<size_t>((end - 6) - cur + 1)));
        if (!hit) break;
        uint8_t rex = hit[-1];
        if ((rex == 0x48 || rex == 0x4C) && (hit[1] & 0xC7) == 0x05) {
          int32_t disp = 0;
          std::memcpy(&disp, hit + 2, sizeof(int32_t));
          uintptr_t leaAddr = reinterpret_cast<uintptr_t>(hit - 1);
          uintptr_t target = leaAddr + 7 + static_cast<intptr_t>(disp);
          if (targetAddrs.count(target) > 0) {
            xrefs.push_back(leaAddr);
          }
        }
        cur = hit + 1;
      }
    });
  }
  return xrefs;
}

#if defined(_M_X64) || defined(__x86_64__)
static uintptr_t FindDirectCallerBySize(
    const std::vector<SectionRange>& textSecs,
    uintptr_t targetFuncStart,
    size_t minSize,
    size_t maxSize,
    uintptr_t moduleBase,
    size_t imageSize) {
  if (targetFuncStart == 0) return 0;
  for (const auto& t : textSecs) {
    if (t.size < 5) continue;
    uintptr_t found = 0;
    ForEachReadableRegionInSection(t, [&](uintptr_t regStart, size_t regSize) {
      if (found != 0 || regSize < 5) return;
      const auto* start = reinterpret_cast<const uint8_t*>(regStart);
      const auto* end = start + regSize;
      const uint8_t* cur = start;
      while (cur + 5 <= end) {
        const auto* hit = static_cast<const uint8_t*>(
            std::memchr(cur, 0xE8, static_cast<size_t>((end - 5) - cur + 1)));
        if (!hit) break;
        int32_t rel = 0;
        std::memcpy(&rel, hit + 1, sizeof(int32_t));
        uintptr_t callAddr = reinterpret_cast<uintptr_t>(hit);
        uintptr_t callTarget = callAddr + 5 + static_cast<intptr_t>(rel);
        if (callTarget == targetFuncStart) {
          auto bounds = LookupFunctionBounds(callAddr, moduleBase, imageSize);
          if (bounds.start != 0 && bounds.start != targetFuncStart && bounds.end > bounds.start) {
            size_t fnSize = bounds.end - bounds.start;
            if (fnSize >= minSize && fnSize <= maxSize) {
              found = bounds.start;
              return;
            }
          }
        }
        cur = hit + 1;
      }
    });
    if (found != 0) return found;
  }
  return 0;
}
#endif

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
      auto pkgIds = ExtractModPackageIds(full);
      RecordMountedPak(full, usedOrder, true, pkgIds);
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
struct LiveRefreshResult {
  bool attempted = false;
  bool ok = false;
  int renamedPackages = 0;
  int reloadedPackages = 0;
  int swappedComponents = 0;
  int updatedMaterials = 0;
  std::string error;
};

LiveRefreshResult ExecuteLivePackageRefresh(const std::set<uint64_t>& targetPkgIds);

struct PakOpRequest {
  enum class Op { Mount, Unmount, Refresh, ListPieces, SetPiece, ResetPieces } op = Op::Mount;
  std::wstring pakPath;
  uint32_t priority = 0;
  bool refresh = true;
  std::string jsonPayload;
  std::string jsonResponse;
  std::atomic<bool> claimed{false};
  bool ok = false;
  std::string error;
  LiveRefreshResult refreshResult;
};

std::map<uint64_t, std::shared_ptr<PakOpRequest>> g_pendingReqs;

void AccumulatePendingRefreshIds(const std::vector<uint64_t>& ids) {
  if (ids.empty()) return;
  std::lock_guard<std::mutex> lock(g_pendingRefreshMutex);
  for (uint64_t id : ids) {
    if (id != 0) g_pendingRefreshPkgIds.insert(id);
  }
}

std::set<uint64_t> TakePendingRefreshIds() {
  std::set<uint64_t> out;
  std::lock_guard<std::mutex> lock(g_pendingRefreshMutex);
  out.swap(g_pendingRefreshPkgIds);
  return out;
}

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
    auto pkgIds = ExtractModPackageIds(normalized);
    RecordMountedPak(normalized, mountOrder, false, pkgIds);
    AccumulatePendingRefreshIds(pkgIds);
    g_hotMountedCount.fetch_add(1);
    g_mountedPakCount.fetch_add(1);
    LogLine("[StudioHotMount] Mounted '" + WideToUtf8(normalized) + "' at priority " +
            std::to_string(mountOrder) + " (" + std::to_string(pkgIds.size()) + " pkgIds)");
    WriteTelemetry();
    if (req->refresh) {
      auto toRefresh = TakePendingRefreshIds();
      if (!toRefresh.empty()) {
        req->refreshResult = ExecuteLivePackageRefresh(toRefresh);
      } else {
        req->refreshResult = LiveRefreshResult{true, true, 0, 0, 0, 0, ""};
      }
    }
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
  std::vector<uint64_t> pkgIds;
  {
    std::lock_guard<std::mutex> lock(g_mountMapMutex);
    auto it = g_mountedPaks.find(key);
    if (it != g_mountedPaks.end()) {
      wasTracked = true;
      trackedPath = it->second.path;
      pkgIds = it->second.packageIds;
    } else {
      size_t slashPos = key.find_last_of(L'/');
      std::wstring targetName = slashPos == std::wstring::npos ? key : key.substr(slashPos + 1);
      int matchCount = 0;
      std::wstring singleMatch;
      std::vector<uint64_t> singleIds;
      for (const auto& kv : g_mountedPaks) {
        if (kv.first.find(L"silveriummods") == std::wstring::npos) continue;
        size_t s = kv.first.find_last_of(L'/');
        std::wstring entryName = s == std::wstring::npos ? kv.first : kv.first.substr(s + 1);
        if (entryName == targetName) {
          ++matchCount;
          singleMatch = kv.second.path;
          singleIds = kv.second.packageIds;
        }
      }
      if (matchCount == 1) {
        wasTracked = true;
        trackedPath = singleMatch;
        pkgIds = std::move(singleIds);
      }
    }
  }

  std::wstring targetPath = wasTracked ? trackedPath : normalized;
  if (pkgIds.empty()) {
    pkgIds = ExtractModPackageIds(targetPath);
  }

  t_intentionalUnmount = true;
  bool ok = CallOrigUnmount(pakPlatform, targetPath);
  t_intentionalUnmount = false;

  if (ok) {
    EraseMountedPak(targetPath);
    EraseMountedPak(normalized);
    if (wasTracked) {
      DecrementMountedPakCount();
    }
    AccumulatePendingRefreshIds(pkgIds);
    req->ok = true;
    LogLine("[StudioHotUnmount] Unmounted '" + WideToUtf8(targetPath) + "' (" +
            std::to_string(pkgIds.size()) + " pkgIds)");
    WriteTelemetry();
    if (req->refresh) {
      auto toRefresh = TakePendingRefreshIds();
      if (!toRefresh.empty()) {
        req->refreshResult = ExecuteLivePackageRefresh(toRefresh);
      } else {
        req->refreshResult = LiveRefreshResult{true, true, 0, 0, 0, 0, ""};
      }
    }
  } else if (!wasTracked) {
    req->ok = true;
    LogLine("[StudioHotUnmount] Already unmounted '" + WideToUtf8(targetPath) + "'");
    if (req->refresh) {
      auto toRefresh = TakePendingRefreshIds();
      if (!toRefresh.empty()) {
        req->refreshResult = ExecuteLivePackageRefresh(toRefresh);
      }
    }
  } else {
    req->ok = false;
    req->error = "FPakPlatformFile::Unmount returned false.";
    LogLine("[StudioHotUnmount] Failed to unmount '" + WideToUtf8(targetPath) + "'");
  }
}

void ExecuteRefreshOnlyDirect(PakOpRequest* req) {
  if (!req) return;
  auto toRefresh = TakePendingRefreshIds();
  if (toRefresh.empty()) {
    req->ok = true;
    req->refreshResult = LiveRefreshResult{true, true, 0, 0, 0, 0, ""};
    return;
  }
  req->refreshResult = ExecuteLivePackageRefresh(toRefresh);
  req->ok = req->refreshResult.ok;
  req->error = req->refreshResult.error;
}

void ExecuteListPiecesDirect(PakOpRequest* req);
void ExecuteSetPieceDirect(PakOpRequest* req);
void ExecuteResetPiecesDirect(PakOpRequest* req);

void RunLateMaterialRepairOnGameThread(HWND hwnd);

LRESULT CALLBACK SilveriumSubclassWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  if (msg == WM_TIMER && wParam == kSilveriumLateCheckTimerId) {
    RunLateMaterialRepairOnGameThread(hwnd);
    return 0;
  }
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
      } else if (req->op == PakOpRequest::Op::Refresh) {
        ExecuteRefreshOnlyDirect(req.get());
      } else if (req->op == PakOpRequest::Op::ListPieces) {
        ExecuteListPiecesDirect(req.get());
      } else if (req->op == PakOpRequest::Op::SetPiece) {
        ExecuteSetPieceDirect(req.get());
      } else if (req->op == PakOpRequest::Op::ResetPieces) {
        ExecuteResetPiecesDirect(req.get());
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
    bool refresh,
    std::string& outErr,
    LiveRefreshResult* outRefresh = nullptr,
    const std::string& jsonPayload = "",
    std::string* outJsonResponse = nullptr) {
  std::lock_guard<std::mutex> opLock(g_pakOpMutex);

  auto req = std::make_shared<PakOpRequest>();
  req->op = op;
  req->pakPath = pakPath;
  req->priority = priority;
  req->refresh = refresh;
  req->jsonPayload = jsonPayload;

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
        12000,
        &result);

    {
      std::lock_guard<std::mutex> lock(g_pendingReqMutex);
      g_pendingReqs.erase(reqId);
    }

    if ((sent != 0 && result == 1) || req->claimed.load()) {
      outErr = req->error;
      if (outRefresh) *outRefresh = req->refreshResult;
      if (outJsonResponse) *outJsonResponse = req->jsonResponse;
      return req->ok;
    }

    outErr = "Game thread busy (SendMessageTimeout timed out)";
    LogLine("[StudioPipe] " + outErr);
    return false;
  }

  if (!req->claimed.exchange(true)) {
    if (op == PakOpRequest::Op::Unmount) {
      ExecuteUnmountDirect(req.get());
    } else if (op == PakOpRequest::Op::Refresh) {
      ExecuteRefreshOnlyDirect(req.get());
    } else if (op == PakOpRequest::Op::ListPieces) {
      ExecuteListPiecesDirect(req.get());
    } else if (op == PakOpRequest::Op::SetPiece) {
      ExecuteSetPieceDirect(req.get());
    } else if (op == PakOpRequest::Op::ResetPieces) {
      ExecuteResetPiecesDirect(req.get());
    } else {
      ExecuteHotMountDirect(req.get());
    }
  }
  if (outJsonResponse) *outJsonResponse = req->jsonResponse;
  outErr = req->error;
  if (outRefresh) *outRefresh = req->refreshResult;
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
  if (len == 0 || len > 1023 || len + 1 > outCap) return false;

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

  wchar_t wbuf[1024];
  if (len > 1023) return false;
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
// AUTOMATIC IN-PLACE UE5.4 PACKAGE RELOAD & COMPONENT SWAP (NO UNSTUCK)
// ============================================================================
struct UeConstInt32ArrayView {
  const int32_t* data = nullptr;
  int32_t num = 0;
  int32_t pad = 0;
};

using FnUObjectRename = bool(__fastcall*)(
    void* obj,
    const wchar_t* inName,
    void* newOuter,
    uint32_t flags);

using FnLoadPackage = void*(__fastcall*)(
    void* inOuter,
    const wchar_t* inLongPackageName,
    uint32_t loadFlags,
    void* inReaderOverride,
    const void* inInstancingContext);

using FnFlushAsyncLoading = void(__fastcall*)(const UeConstInt32ArrayView* requestIds);
using FnStaticFindObject = void*(__fastcall*)(
    void* cls,
    void* inOuter,
    const wchar_t* inName,
    bool exactClass);
using FnProcessEvent = void(__fastcall*)(void* obj, void* ufunc, void* parms);
using FnSetSkinnedAssetVtbl = void(__fastcall*)(void* comp, void* newMesh, bool bReinitPose);

__declspec(noinline) static void SafeCallStaticFindObjectSeh(
    FnStaticFindObject fn,
    void* cls,
    void* inOuter,
    const wchar_t* inName,
    bool exactClass,
    void** outObj,
    uint32_t* outSehCode) {
  *outObj = nullptr;
  *outSehCode = 0;
  __try {
    *outObj = fn(cls, inOuter, inName, exactClass);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    *outSehCode = GetExceptionCode();
  }
}

__declspec(noinline) static void SafeCallFlushAsyncLoadingSeh(
    FnFlushAsyncLoading fn,
    uint32_t* outSehCode) {
  *outSehCode = 0;
  UeConstInt32ArrayView emptyView{};
  __try {
    fn(&emptyView);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    *outSehCode = GetExceptionCode();
  }
}

__declspec(noinline) static void SafeCallRenameSeh(
    FnUObjectRename fn,
    void* obj,
    const wchar_t* newName,
    uint32_t flags,
    bool* outRes,
    uint32_t* outSehCode) {
  *outRes = false;
  *outSehCode = 0;
  __try {
    *outRes = fn(obj, newName, nullptr, flags);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    *outSehCode = GetExceptionCode();
  }
}

__declspec(noinline) static void SafeCallLoadPackageSeh(
    FnLoadPackage fn,
    const wchar_t* pkgPath,
    void** outPkg,
    uint32_t* outSehCode) {
  *outPkg = nullptr;
  *outSehCode = 0;
  __try {
    *outPkg = fn(nullptr, pkgPath, 0, nullptr, nullptr);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    *outSehCode = GetExceptionCode();
  }
}

__declspec(noinline) static void SafeCallProcessEventSeh(
    FnProcessEvent fn,
    void* obj,
    void* ufunc,
    void* parms,
    uint32_t* outSehCode) {
  *outSehCode = 0;
  __try {
    fn(obj, ufunc, parms);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    *outSehCode = GetExceptionCode();
  }
}

__declspec(noinline) static void SafeCallSetSkinnedAssetVtblSeh(
    FnSetSkinnedAssetVtbl fn,
    void* comp,
    void* newMesh,
    bool bReinitPose,
    uint32_t* outSehCode) {
  *outSehCode = 0;
  __try {
    fn(comp, newMesh, bReinitPose);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    *outSehCode = GetExceptionCode();
  }
}

struct LiveRefreshEngine {
  bool attempted = false;
  bool ready = false;
  bool verifiedSp54Profile = false;
  uintptr_t moduleBase = 0;
  uintptr_t fnamePoolAddr = 0;
  uintptr_t objObjectsAddr = 0;
  uint32_t itemStride = 24;
  size_t superStructOffset = 0;

  uintptr_t clsPackage = 0;
  uintptr_t clsSkinnedAsset = 0;
  uintptr_t clsSkeletalMesh = 0;
  uintptr_t clsSkinnedMeshComponent = 0;
  uintptr_t clsSkeletalMeshComponent = 0;
  uintptr_t clsPlayerController = 0;
  uintptr_t clsActor = 0;
  uintptr_t clsMaterialInterface = 0;
  uintptr_t clsMaterialInstance = 0;
  uintptr_t clsTexture = 0;
  uintptr_t clsSkeleton = 0;
  uintptr_t clsPhysicsAsset = 0;
  uintptr_t clsMetaData = 0;
  uintptr_t cdoSkeletalMeshComponent = 0;

  uintptr_t ufnGetSkinnedAsset = 0;
  uintptr_t ufnSetSkinnedAssetAndUpdate = 0;
  uintptr_t ufnGetNumMaterials = 0;
  uintptr_t ufnGetMaterial = 0;
  uintptr_t ufnSetMaterial = 0;
  uintptr_t ufnCleanUpOverrideMaterials = 0;
  uintptr_t ufnShowMaterialSection = 0;
  uintptr_t ufnShowAllMaterialSections = 0;
  uintptr_t ufnSetVisibility = 0;
  uintptr_t ufnIsVisible = 0;
  uintptr_t ufnK2GetPawn = 0;
  uintptr_t ufnGetViewTarget = 0;
  uintptr_t ufnIsLocalPlayerController = 0;
  uintptr_t ufnActorIsHidden = 0;
  uintptr_t ufnGetAttachParentActor = 0;
  uintptr_t ufnGetOwner = 0;
  uintptr_t ufnWasRecentlyRendered = 0;
  uintptr_t ufnGetAnimInstance = 0;
  uintptr_t ufnGetPostProcessInstance = 0;

  FnUObjectRename fnRename = nullptr;
  FnLoadPackage fnLoadPackage = nullptr;
  FnFlushAsyncLoading fnFlushAsync = nullptr;
  FnStaticFindObject fnStaticFindObject = nullptr;

  int32_t processEventSlot = -1;
  int32_t setSkinnedAssetVtblSlot = -1;
  std::vector<SectionRange> textSecs;
};

struct VanillaMeshMemo {
  std::wstring pkgPathLower;
  std::string objNameLower;
};

LiveRefreshEngine g_liveEngine;
std::atomic<uint64_t> g_renameCounter{1};
std::map<uintptr_t, std::wstring> g_hiddenModOnlyComps;
std::map<uintptr_t, std::set<int32_t>> g_hiddenPieceSlots;
std::set<uintptr_t> g_hiddenPieceComps;
std::set<uintptr_t> g_lastScannedComps;
uintptr_t g_cachedLocalPc = 0;

FnProcessEvent g_origProcessEvent = nullptr;
std::atomic<bool> g_processEventHooked{false};
std::atomic<bool> g_hasActivePieceOverrides{false};
std::mutex g_pieceOverrideMutex;
constexpr size_t kMaxWatchedAnimInsts = 16;
std::atomic<uintptr_t> g_watchedAnimInsts[kMaxWatchedAnimInsts]{};
std::atomic<uintptr_t> g_watchedAnimComps[kMaxWatchedAnimInsts]{};
thread_local bool t_inSilveriumPieceEnforce = false;
std::map<uintptr_t, VanillaMeshMemo> g_compVanillaMesh;
std::map<uintptr_t, uintptr_t> g_lateCheckComps;
int g_lateCheckTicksLeft = 0;

constexpr size_t kSp54OverrideMaterialsOffset = 0x05F0;
constexpr size_t kSp54MatInstanceParentOffset = 0x0130;
constexpr size_t kSp54MatInstanceTexParamsOffset = 0x01D8;
constexpr size_t kSp54TexParamStride = 0x28;
constexpr size_t kSp54TexParamValueOffset = 0x10;
constexpr size_t kSp54SkeletalMeshMaterialsOffset = 0x01A8;
constexpr size_t kSp54SkeletalMaterialStride = 0x28;
constexpr size_t kSp54SpmiCompEntriesOffset = 0x05F8;
constexpr size_t kSp54SpmiEffectEntryStride = 0x18;
constexpr size_t kSp54SpmiFlatMatsOffset = 0x0258;
constexpr uint32_t kSp54SetSkinnedAssetVtblOffset = 0x0AF8;

bool IsAddrInExecSections(uintptr_t addr, const std::vector<SectionRange>& textSecs) {
  for (const auto& s : textSecs) {
    if (addr >= s.base && addr < s.base + s.size) return true;
  }
  return false;
}

bool ResolveObjectNameWithNumber(
    uintptr_t fnamePoolAddr,
    uintptr_t objAddr,
    std::string& out,
    ProbeRegionCache* cache) {
  uint32_t compIdx = 0;
  uint32_t num = 0;
  if (!SafeCopyBytes(&compIdx, objAddr + 0x18, sizeof(compIdx), cache)) return false;
  if (!SafeCopyBytes(&num, objAddr + 0x1C, sizeof(num), cache)) return false;
  char base[1024]{};
  if (!ResolveFNameFromPool(fnamePoolAddr, compIdx, base, sizeof(base), cache)) return false;
  out = base;
  if (num > 0) {
    out += "_";
    out += std::to_string(num - 1);
  }
  return true;
}

uintptr_t GetOutermostPackage(uintptr_t obj, ProbeRegionCache* cache) {
  uintptr_t cur = obj;
  for (int hop = 0; hop < 16; ++hop) {
    uintptr_t outer = 0;
    if (!SafeCopyBytes(&outer, cur + 0x20, sizeof(outer), cache) || outer < 0x10000) {
      return cur;
    }
    cur = outer;
  }
  return 0;
}

bool IsObjectA(uintptr_t obj, uintptr_t targetCls, ProbeRegionCache* cache) {
  if (!obj || !targetCls || g_liveEngine.superStructOffset == 0) return false;
  uintptr_t cls = 0;
  if (!SafeCopyBytes(&cls, obj + 0x10, sizeof(cls), cache) || cls < 0x10000) return false;
  for (int hop = 0; hop < 16 && cls >= 0x10000; ++hop) {
    if (cls == targetCls) return true;
    uintptr_t next = 0;
    if (!SafeCopyBytes(&next, cls + g_liveEngine.superStructOffset, sizeof(next), cache)) break;
    cls = next;
  }
  return false;
}

FnProcessEvent GetObjectProcessEventFn(uintptr_t obj, ProbeRegionCache* cache) {
  if (g_liveEngine.processEventSlot < 0) return nullptr;
  uintptr_t vtbl = 0;
  if (!SafeCopyBytes(&vtbl, obj, sizeof(vtbl), cache) || vtbl < 0x10000) return nullptr;
  uintptr_t fnPtr = 0;
  if (!SafeCopyBytes(&fnPtr, vtbl + static_cast<size_t>(g_liveEngine.processEventSlot) * sizeof(uintptr_t), sizeof(fnPtr), cache)) {
    return nullptr;
  }
  if (!IsAddrInExecSections(fnPtr, g_liveEngine.textSecs)) return nullptr;
  return reinterpret_cast<FnProcessEvent>(fnPtr);
}

FnSetSkinnedAssetVtbl GetSetSkinnedAssetVtblFn(uintptr_t comp, ProbeRegionCache* cache) {
  if (g_liveEngine.setSkinnedAssetVtblSlot < 0) return nullptr;
  uintptr_t vtbl = 0;
  if (!SafeCopyBytes(&vtbl, comp, sizeof(vtbl), cache) || vtbl < 0x10000) return nullptr;
  uintptr_t fnPtr = 0;
  if (!SafeCopyBytes(&fnPtr, vtbl + static_cast<size_t>(g_liveEngine.setSkinnedAssetVtblSlot) * sizeof(uintptr_t), sizeof(fnPtr), cache)) {
    return nullptr;
  }
  if (!IsAddrInExecSections(fnPtr, g_liveEngine.textSecs)) return nullptr;
  return reinterpret_cast<FnSetSkinnedAssetVtbl>(fnPtr);
}

bool EnsureLiveRefreshEngineReady(std::string& outErr) {
  if (g_liveEngine.ready) return true;
  if (g_liveEngine.attempted) {
    outErr = "Live refresh engine initialization previously failed";
    return false;
  }
  g_liveEngine.attempted = true;

  HMODULE hExe = GetModuleHandleW(nullptr);
  if (!hExe) {
    outErr = "GetModuleHandleW(nullptr) failed";
    return false;
  }
  uintptr_t baseAddr = reinterpret_cast<uintptr_t>(hExe);
  auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(baseAddr);
  auto nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(baseAddr + dos->e_lfanew);
  size_t imageSize = nt->OptionalHeader.SizeOfImage;
  g_liveEngine.moduleBase = baseAddr;

  auto allSecs = GetAllSections(hExe);
  std::vector<SectionRange> textSecs;
  std::vector<SectionRange> rdataSecs;
  std::vector<SectionRange> dataSecs;
  for (const auto& s : allSecs) {
    bool isExec = (s.characteristics & IMAGE_SCN_MEM_EXECUTE) != 0;
    bool isWrite = (s.characteristics & IMAGE_SCN_MEM_WRITE) != 0;
    bool isRead = (s.characteristics & IMAGE_SCN_MEM_READ) != 0;
    if (isExec) {
      textSecs.push_back(s);
    } else if (isWrite && isRead) {
      dataSecs.push_back(s);
    } else if (isRead) {
      rdataSecs.push_back(s);
    }
  }
  g_liveEngine.textSecs = textSecs;

  ProbeRegionCache cache{};

  // 1. Locate FNamePool via "None" + "ByteProperty"
  uintptr_t fnamePoolAddr = 0;
  for (const auto& sec : dataSecs) {
    if (fnamePoolAddr != 0) break;
    if (sec.size < 0x20) continue;
    for (size_t off = 0x10; off + sizeof(uintptr_t) <= sec.size; off += sizeof(uintptr_t)) {
      uintptr_t slotAddr = sec.base + off;
      uintptr_t ptr = 0;
      if (!SafeCopyBytes(&ptr, slotAddr, sizeof(ptr), &cache)) {
        off += 0xFF8;
        continue;
      }
      if (ptr < 0x10000 || (ptr & 1) != 0) continue;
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
    outErr = "Could not locate FNamePool";
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }
  g_liveEngine.fnamePoolAddr = fnamePoolAddr;

  // 2 & 3. .pdata-verified UE 5.4.1 fast-path, with fast memchr + FStaticBasicLogRecord fallback
  uintptr_t objObjectsAddr = 0;
  uint32_t stride = 0;
  uintptr_t chunksPtr = 0;
  int32_t numElements = 0;

#if defined(_M_X64) || defined(__x86_64__)
  // Match the 4-function UE 5.4.1 constellation via .pdata bounds.
  // Check delta=0 (Global), delta=-0x1A0 (known Epic build), then scan .pdata
  // for any shifted build matching the exact function sizes and relative offsets.
  constexpr uintptr_t kFlushRva = 0x01507CE0;
  constexpr uintptr_t kFlushEndRva = 0x01507D30;
  constexpr uintptr_t kRenameRva = 0x015E4910;
  constexpr uintptr_t kRenameEndRva = 0x015E4D9F;
  constexpr uintptr_t kLoadRva = 0x0167F8E0;
  constexpr uintptr_t kLoadEndRva = 0x0167FC1C;
  constexpr uintptr_t kFindRva = 0x0168BBD0;
  constexpr uintptr_t kFindEndRva = 0x0168BD6B;

  constexpr uintptr_t kFlushSize = kFlushEndRva - kFlushRva;
  constexpr uintptr_t kRenameDelta = kRenameRva - kFlushRva;
  constexpr uintptr_t kRenameSize = kRenameEndRva - kRenameRva;
  constexpr uintptr_t kLoadDelta = kLoadRva - kFlushRva;
  constexpr uintptr_t kLoadSize = kLoadEndRva - kLoadRva;
  constexpr uintptr_t kFindDelta = kFindRva - kFlushRva;
  constexpr uintptr_t kFindSize = kFindEndRva - kFindRva;

  auto checkConstellationAt = [&](uintptr_t flushAddr, FuncBounds& outFlush, FuncBounds& outRename,
                                  FuncBounds& outLoad, FuncBounds& outFind) -> bool {
    auto checked = [&](uintptr_t addr, uintptr_t expectedSize) -> FuncBounds {
      auto bounds = LookupFunctionBounds(addr, baseAddr, imageSize);
      if (bounds.start != addr || bounds.end != addr + expectedSize ||
          !IsAddrInExecSections(bounds.start, textSecs) ||
          !IsRangeReadable(bounds.start, 16, &cache)) {
        return {};
      }
      return bounds;
    };
    outFlush = checked(flushAddr, kFlushSize);
    if (!outFlush.start) return false;
    outRename = checked(flushAddr + kRenameDelta, kRenameSize);
    if (!outRename.start) return false;
    outLoad = checked(flushAddr + kLoadDelta, kLoadSize);
    if (!outLoad.start) return false;
    outFind = checked(flushAddr + kFindDelta, kFindSize);
    return outFind.start != 0;
  };

  bool epicBuild = false;
  {
    std::lock_guard<std::mutex> lock(g_mutex);
    epicBuild = g_exeSha256 == "95eae3002b9ae64c818ae766eb83b4e925a0bfa8c461d5631ce04a75b1d14c4c";
  }

  FuncBounds bFlush{}, bRename{}, bLoad{}, bFind{};
  intptr_t matchedDelta = 0;
  bool matchedConstellation = false;

  const intptr_t fastDeltas[2] = {epicBuild ? -0x1A0 : 0, epicBuild ? 0 : -0x1A0};
  for (intptr_t d : fastDeltas) {
    if (d < 0 && static_cast<uintptr_t>(-d) >= kFlushRva) continue;
    uintptr_t candidateFlush = static_cast<uintptr_t>(static_cast<intptr_t>(baseAddr + kFlushRva) + d);
    if (checkConstellationAt(candidateFlush, bFlush, bRename, bLoad, bFind)) {
      matchedDelta = d;
      matchedConstellation = true;
      break;
    }
  }

  if (!matchedConstellation && imageSize > sizeof(IMAGE_DOS_HEADER) + sizeof(IMAGE_NT_HEADERS64)) {
    const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(baseAddr);
    if (dos->e_magic == IMAGE_DOS_SIGNATURE && dos->e_lfanew > 0 &&
        static_cast<size_t>(dos->e_lfanew) + sizeof(IMAGE_NT_HEADERS64) <= imageSize) {
      const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(baseAddr + dos->e_lfanew);
      if (nt->Signature == IMAGE_NT_SIGNATURE) {
        const auto& excDir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_EXCEPTION];
        if (excDir.VirtualAddress > 0 && excDir.Size >= sizeof(RUNTIME_FUNCTION) &&
            excDir.VirtualAddress + excDir.Size <= imageSize) {
          const auto* table = reinterpret_cast<const RUNTIME_FUNCTION*>(baseAddr + excDir.VirtualAddress);
          const size_t entryCount = excDir.Size / sizeof(RUNTIME_FUNCTION);
          for (size_t i = 0; i < entryCount; ++i) {
            const uint32_t begin = table[i].BeginAddress;
            const uint32_t end = table[i].EndAddress;
            if (end <= begin || (end - begin) != kFlushSize) continue;
            uintptr_t candidateFlush = baseAddr + begin;
            if (checkConstellationAt(candidateFlush, bFlush, bRename, bLoad, bFind)) {
              matchedDelta = static_cast<intptr_t>(begin) - static_cast<intptr_t>(kFlushRva);
              matchedConstellation = true;
              break;
            }
          }
        }
      }
    }
  }

  if (matchedConstellation) {
    bool globalProfileOk =
        matchedDelta == 0 &&
        !epicBuild &&
        ValidateChunkedObjectArray(baseAddr + 0x0C60B460, fnamePoolAddr, &stride, &chunksPtr, &numElements, &cache);
    if (globalProfileOk) {
      g_liveEngine.verifiedSp54Profile = true;
      objObjectsAddr = baseAddr + 0x0C60B460;
    } else {
      std::ostringstream mlog;
      mlog << "[LiveRefresh] Matched shifted/Epic UE 5.4 function ranges (delta="
           << (matchedDelta >= 0 ? "+0x" : "-0x") << std::hex
           << (matchedDelta >= 0 ? matchedDelta : -matchedDelta) << ")";
      LogLine(mlog.str());
    }
    g_liveEngine.fnFlushAsync = reinterpret_cast<FnFlushAsyncLoading>(bFlush.start);
    g_liveEngine.fnRename = reinterpret_cast<FnUObjectRename>(bRename.start);
    g_liveEngine.fnLoadPackage = reinterpret_cast<FnLoadPackage>(bLoad.start);
    g_liveEngine.fnStaticFindObject = reinterpret_cast<FnStaticFindObject>(bFind.start);
  }
#endif

  if (objObjectsAddr == 0) {
    static const uint8_t kObjAob[] = {
        0x48, 0x8B, 0x05, 0x00, 0x00, 0x00, 0x00,
        0x48, 0x8B, 0x0C, 0xC8,
        0x48, 0x8D, 0x04, 0xD1,
    };
    for (const auto& sec : textSecs) {
      if (objObjectsAddr != 0 || sec.size < sizeof(kObjAob)) break;
      ForEachReadableRegionInSection(sec, [&](uintptr_t regStart, size_t regSize) {
        if (objObjectsAddr != 0 || regSize < sizeof(kObjAob)) return;
        const auto* start = reinterpret_cast<const uint8_t*>(regStart);
        const auto* end = start + regSize;
        const uint8_t* cur = start + 1;
        while (cur + 14 <= end) {
          const auto* hit = static_cast<const uint8_t*>(
              std::memchr(cur, 0x8B, static_cast<size_t>((end - 14) - cur + 1)));
          if (!hit) break;
          if (hit[-1] == 0x48 && hit[1] == 0x05 &&
              std::memcmp(hit + 6, kObjAob + 7, sizeof(kObjAob) - 7) == 0) {
            int32_t disp = 0;
            std::memcpy(&disp, hit + 2, sizeof(disp));
            uintptr_t insnStart = reinterpret_cast<uintptr_t>(hit - 1);
            uintptr_t target = insnStart + 7 + static_cast<intptr_t>(disp);
            if (ValidateChunkedObjectArray(target, fnamePoolAddr, &stride, &chunksPtr, &numElements, &cache)) {
              objObjectsAddr = target;
              return;
            }
          }
          cur = hit + 1;
        }
      });
    }
  }
  if (objObjectsAddr == 0) {
    for (const auto& sec : dataSecs) {
      if (objObjectsAddr != 0 || sec.size < 0x20) break;
      for (size_t off = 0; off + 0x20 <= sec.size; off += sizeof(uintptr_t)) {
        uintptr_t candidate = sec.base + off;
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
    outErr = "Could not locate GUObjectArray";
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }
  g_liveEngine.objObjectsAddr = objObjectsAddr;
  g_liveEngine.itemStride = stride;

#if defined(_M_X64) || defined(__x86_64__)
  auto resolveXrefFunc = [&](const wchar_t* needle) -> uintptr_t {
    auto xrefs = FindWideStringXrefs(rdataSecs, textSecs, needle, false, true, &dataSecs);
    for (uintptr_t xr : xrefs) {
      auto bounds = LookupFunctionBounds(xr, baseAddr, imageSize);
      if (bounds.start != 0) return bounds.start;
    }
    return 0;
  };
  if (!g_liveEngine.fnRename) {
    g_liveEngine.fnRename = reinterpret_cast<FnUObjectRename>(
        resolveXrefFunc(L"Renaming an object (%s) on top of an existing object (%s) is not allowed"));
  }
  if (!g_liveEngine.fnLoadPackage) {
    uintptr_t loadInternal = resolveXrefFunc(L"LoadPackage can't find package %s.");
    if (loadInternal != 0) {
      uintptr_t wrapper = FindDirectCallerBySize(textSecs, loadInternal, 0x180, 0x600, baseAddr, imageSize);
      g_liveEngine.fnLoadPackage = reinterpret_cast<FnLoadPackage>(wrapper ? wrapper : loadInternal);
    }
  }
  if (!g_liveEngine.fnFlushAsync) {
    uintptr_t flushInternal = resolveXrefFunc(L"FlushAsyncLoading(%s): %d QueuedPackages, %d AsyncPackages");
    if (flushInternal != 0) {
      uintptr_t wrapper = FindDirectCallerBySize(textSecs, flushInternal, 0x20, 0xC0, baseAddr, imageSize);
      g_liveEngine.fnFlushAsync = reinterpret_cast<FnFlushAsyncLoading>(wrapper ? wrapper : flushInternal);
    }
  }
  if (!g_liveEngine.fnStaticFindObject) {
    uintptr_t findFast = resolveXrefFunc(
        L"Illegal call to StaticFindObjectFast() while serializing object data or garbage collecting!");
    if (findFast != 0) {
      uintptr_t wrapper = FindDirectCallerBySize(textSecs, findFast, 0xC0, 0x350, baseAddr, imageSize);
      if (wrapper != 0) {
        g_liveEngine.fnStaticFindObject = reinterpret_cast<FnStaticFindObject>(wrapper);
      }
    }
  }
#endif
  if (!g_liveEngine.fnRename || !g_liveEngine.fnLoadPackage || !g_liveEngine.fnFlushAsync) {
    std::ostringstream oss;
    oss << "Could not resolve required engine functions"
        << " Rename=+0x" << std::hex << (g_liveEngine.fnRename ? (reinterpret_cast<uintptr_t>(g_liveEngine.fnRename) - baseAddr) : 0)
        << " LoadPackage=+0x" << (g_liveEngine.fnLoadPackage ? (reinterpret_cast<uintptr_t>(g_liveEngine.fnLoadPackage) - baseAddr) : 0)
        << " FlushAsync=+0x" << (g_liveEngine.fnFlushAsync ? (reinterpret_cast<uintptr_t>(g_liveEngine.fnFlushAsync) - baseAddr) : 0)
        << " StaticFindObject=+0x" << (g_liveEngine.fnStaticFindObject ? (reinterpret_cast<uintptr_t>(g_liveEngine.fnStaticFindObject) - baseAddr) : 0);
    outErr = oss.str();
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }

  // 4. Resolve UE classes, CDO, and UFunctions (O(1) via StaticFindObject first, GUObjectArray fallback)
  if (g_liveEngine.fnStaticFindObject) {
    auto findObj = [&](const wchar_t* fullPath) -> uintptr_t {
      void* found = nullptr;
      uint32_t seh = 0;
      SafeCallStaticFindObjectSeh(g_liveEngine.fnStaticFindObject, nullptr, nullptr, fullPath, false, &found, &seh);
      return (seh == 0 && found != nullptr) ? reinterpret_cast<uintptr_t>(found) : 0;
    };
    auto findUFunction = [&](const wchar_t* colonPath, const wchar_t* dotPath) -> uintptr_t {
      uintptr_t fn = findObj(colonPath);
      if (!fn) fn = findObj(dotPath);
      return fn;
    };
    g_liveEngine.clsPackage = findObj(L"/Script/CoreUObject.Package");
    g_liveEngine.clsMetaData = findObj(L"/Script/CoreUObject.MetaData");
    g_liveEngine.clsSkinnedAsset = findObj(L"/Script/Engine.SkinnedAsset");
    g_liveEngine.clsSkeletalMesh = findObj(L"/Script/Engine.SkeletalMesh");
    g_liveEngine.clsSkinnedMeshComponent = findObj(L"/Script/Engine.SkinnedMeshComponent");
    g_liveEngine.clsSkeletalMeshComponent = findObj(L"/Script/Engine.SkeletalMeshComponent");
    g_liveEngine.clsPlayerController = findObj(L"/Script/Engine.PlayerController");
    g_liveEngine.clsActor = findObj(L"/Script/Engine.Actor");
    g_liveEngine.clsMaterialInterface = findObj(L"/Script/Engine.MaterialInterface");
    g_liveEngine.clsMaterialInstance = findObj(L"/Script/Engine.MaterialInstance");
    g_liveEngine.clsTexture = findObj(L"/Script/Engine.Texture");
    g_liveEngine.clsSkeleton = findObj(L"/Script/Engine.Skeleton");
    g_liveEngine.clsPhysicsAsset = findObj(L"/Script/Engine.PhysicsAsset");
    g_liveEngine.cdoSkeletalMeshComponent = findObj(L"/Script/Engine.Default__SkeletalMeshComponent");
    g_liveEngine.ufnGetSkinnedAsset = findUFunction(
        L"/Script/Engine.SkinnedMeshComponent:GetSkinnedAsset",
        L"/Script/Engine.SkinnedMeshComponent.GetSkinnedAsset");
    g_liveEngine.ufnSetSkinnedAssetAndUpdate = findUFunction(
        L"/Script/Engine.SkinnedMeshComponent:SetSkinnedAssetAndUpdate",
        L"/Script/Engine.SkinnedMeshComponent.SetSkinnedAssetAndUpdate");
    g_liveEngine.ufnGetNumMaterials = findUFunction(
        L"/Script/Engine.PrimitiveComponent:GetNumMaterials",
        L"/Script/Engine.PrimitiveComponent.GetNumMaterials");
    if (!g_liveEngine.ufnGetNumMaterials) {
      g_liveEngine.ufnGetNumMaterials = findUFunction(
          L"/Script/Engine.MeshComponent:GetNumMaterials",
          L"/Script/Engine.MeshComponent.GetNumMaterials");
    }
    g_liveEngine.ufnGetMaterial = findUFunction(
        L"/Script/Engine.PrimitiveComponent:GetMaterial",
        L"/Script/Engine.PrimitiveComponent.GetMaterial");
    if (!g_liveEngine.ufnGetMaterial) {
      g_liveEngine.ufnGetMaterial = findUFunction(
          L"/Script/Engine.MeshComponent:GetMaterial",
          L"/Script/Engine.MeshComponent.GetMaterial");
    }
    g_liveEngine.ufnSetMaterial = findUFunction(
        L"/Script/Engine.PrimitiveComponent:SetMaterial",
        L"/Script/Engine.PrimitiveComponent.SetMaterial");
    if (!g_liveEngine.ufnSetMaterial) {
      g_liveEngine.ufnSetMaterial = findUFunction(
          L"/Script/Engine.MeshComponent:SetMaterial",
          L"/Script/Engine.MeshComponent.SetMaterial");
    }
    g_liveEngine.ufnCleanUpOverrideMaterials = findUFunction(
        L"/Script/Engine.MeshComponent:CleanUpOverrideMaterials",
        L"/Script/Engine.MeshComponent.CleanUpOverrideMaterials");
    if (!g_liveEngine.ufnCleanUpOverrideMaterials) {
      g_liveEngine.ufnCleanUpOverrideMaterials = findUFunction(
          L"/Script/Engine.PrimitiveComponent:CleanUpOverrideMaterials",
          L"/Script/Engine.PrimitiveComponent.CleanUpOverrideMaterials");
    }
    g_liveEngine.ufnShowMaterialSection = findUFunction(
        L"/Script/Engine.SkinnedMeshComponent:ShowMaterialSection",
        L"/Script/Engine.SkinnedMeshComponent.ShowMaterialSection");
    g_liveEngine.ufnShowAllMaterialSections = findUFunction(
        L"/Script/Engine.SkinnedMeshComponent:ShowAllMaterialSections",
        L"/Script/Engine.SkinnedMeshComponent.ShowAllMaterialSections");
    g_liveEngine.ufnSetVisibility = findUFunction(
        L"/Script/Engine.SceneComponent:SetVisibility",
        L"/Script/Engine.SceneComponent.SetVisibility");
    g_liveEngine.ufnIsVisible = findUFunction(
        L"/Script/Engine.SceneComponent:IsVisible",
        L"/Script/Engine.SceneComponent.IsVisible");
    g_liveEngine.ufnK2GetPawn = findUFunction(
        L"/Script/Engine.Controller:K2_GetPawn",
        L"/Script/Engine.Controller.K2_GetPawn");
    g_liveEngine.ufnGetViewTarget = findUFunction(
        L"/Script/Engine.PlayerController:GetViewTarget",
        L"/Script/Engine.PlayerController.GetViewTarget");
    g_liveEngine.ufnIsLocalPlayerController = findUFunction(
        L"/Script/Engine.Controller:IsLocalPlayerController",
        L"/Script/Engine.Controller.IsLocalPlayerController");
    g_liveEngine.ufnActorIsHidden = findUFunction(
        L"/Script/Engine.Actor:IsHidden",
        L"/Script/Engine.Actor.IsHidden");
    g_liveEngine.ufnGetAttachParentActor = findUFunction(
        L"/Script/Engine.Actor:GetAttachParentActor",
        L"/Script/Engine.Actor.GetAttachParentActor");
    g_liveEngine.ufnGetOwner = findUFunction(
        L"/Script/Engine.ActorComponent:GetOwner",
        L"/Script/Engine.ActorComponent.GetOwner");
    g_liveEngine.ufnWasRecentlyRendered = findUFunction(
        L"/Script/Engine.PrimitiveComponent:WasRecentlyRendered",
        L"/Script/Engine.PrimitiveComponent.WasRecentlyRendered");
    g_liveEngine.ufnGetAnimInstance = findUFunction(
        L"/Script/Engine.SkeletalMeshComponent:GetAnimInstance",
        L"/Script/Engine.SkeletalMeshComponent.GetAnimInstance");
    g_liveEngine.ufnGetPostProcessInstance = findUFunction(
        L"/Script/Engine.SkeletalMeshComponent:GetPostProcessInstance",
        L"/Script/Engine.SkeletalMeshComponent.GetPostProcessInstance");
  }

  bool missingCoreObjs =
      !g_liveEngine.clsPackage || !g_liveEngine.clsSkinnedAsset || !g_liveEngine.clsSkinnedMeshComponent ||
      !g_liveEngine.clsSkeletalMeshComponent || !g_liveEngine.clsMaterialInterface ||
      !g_liveEngine.clsTexture || !g_liveEngine.cdoSkeletalMeshComponent ||
      !g_liveEngine.ufnGetSkinnedAsset || !g_liveEngine.ufnSetSkinnedAssetAndUpdate ||
      !g_liveEngine.ufnGetNumMaterials || !g_liveEngine.ufnGetMaterial || !g_liveEngine.ufnSetMaterial;

  if (missingCoreObjs) {
    int32_t numChunks = (numElements + 65535) / 65536;
    std::string objName, clsName, outerName;
    for (int32_t c = 0; c < numChunks; ++c) {
      uintptr_t chunkPtr = 0;
      if (!SafeCopyBytes(&chunkPtr, chunksPtr + static_cast<size_t>(c) * sizeof(uintptr_t), sizeof(chunkPtr), &cache) ||
          chunkPtr < 0x10000) {
        continue;
      }
      int32_t count = std::min<int32_t>(65536, numElements - c * 65536);
      for (int32_t i = 0; i < count; ++i) {
        uintptr_t obj = 0;
        if (!SafeCopyBytes(&obj, chunkPtr + static_cast<size_t>(i) * stride, sizeof(obj), &cache) || obj < 0x10000) {
          continue;
        }
        uintptr_t cls = 0;
        uintptr_t outer = 0;
        if (!SafeCopyBytes(&cls, obj + 0x10, sizeof(cls), &cache) || cls < 0x10000) continue;
        if (!SafeCopyBytes(&outer, obj + 0x20, sizeof(outer), &cache) || outer < 0x10000) continue;
        if (!ResolveObjectNameWithNumber(fnamePoolAddr, cls, clsName, &cache)) continue;
        if (clsName != "Class" && clsName != "Function" && clsName != "SkeletalMeshComponent") continue;
        if (!ResolveObjectNameWithNumber(fnamePoolAddr, obj, objName, &cache)) continue;
        if (!ResolveObjectNameWithNumber(fnamePoolAddr, outer, outerName, &cache)) continue;

        if (clsName == "Class") {
          if (outerName == "/Script/CoreUObject") {
            if (objName == "Package" && !g_liveEngine.clsPackage) g_liveEngine.clsPackage = obj;
            else if (objName == "MetaData" && !g_liveEngine.clsMetaData) g_liveEngine.clsMetaData = obj;
          } else if (outerName == "/Script/Engine") {
            if (objName == "SkinnedAsset" && !g_liveEngine.clsSkinnedAsset) g_liveEngine.clsSkinnedAsset = obj;
            else if (objName == "SkeletalMesh" && !g_liveEngine.clsSkeletalMesh) g_liveEngine.clsSkeletalMesh = obj;
            else if (objName == "SkinnedMeshComponent" && !g_liveEngine.clsSkinnedMeshComponent) g_liveEngine.clsSkinnedMeshComponent = obj;
            else if (objName == "SkeletalMeshComponent" && !g_liveEngine.clsSkeletalMeshComponent) g_liveEngine.clsSkeletalMeshComponent = obj;
            else if (objName == "PlayerController" && !g_liveEngine.clsPlayerController) g_liveEngine.clsPlayerController = obj;
            else if (objName == "Actor" && !g_liveEngine.clsActor) g_liveEngine.clsActor = obj;
            else if (objName == "MaterialInterface" && !g_liveEngine.clsMaterialInterface) g_liveEngine.clsMaterialInterface = obj;
            else if (objName == "MaterialInstance" && !g_liveEngine.clsMaterialInstance) g_liveEngine.clsMaterialInstance = obj;
            else if (objName == "Texture" && !g_liveEngine.clsTexture) g_liveEngine.clsTexture = obj;
            else if (objName == "Skeleton" && !g_liveEngine.clsSkeleton) g_liveEngine.clsSkeleton = obj;
            else if (objName == "PhysicsAsset" && !g_liveEngine.clsPhysicsAsset) g_liveEngine.clsPhysicsAsset = obj;
          }
        } else if (clsName == "SkeletalMeshComponent" && outerName == "/Script/Engine" &&
                   objName == "Default__SkeletalMeshComponent" && !g_liveEngine.cdoSkeletalMeshComponent) {
          g_liveEngine.cdoSkeletalMeshComponent = obj;
        } else if (clsName == "Function") {
          if (outerName == "SkinnedMeshComponent") {
            if (objName == "GetSkinnedAsset" && !g_liveEngine.ufnGetSkinnedAsset) g_liveEngine.ufnGetSkinnedAsset = obj;
            else if (objName == "SetSkinnedAssetAndUpdate" && !g_liveEngine.ufnSetSkinnedAssetAndUpdate) g_liveEngine.ufnSetSkinnedAssetAndUpdate = obj;
            else if (objName == "ShowMaterialSection" && !g_liveEngine.ufnShowMaterialSection) g_liveEngine.ufnShowMaterialSection = obj;
            else if (objName == "ShowAllMaterialSections" && !g_liveEngine.ufnShowAllMaterialSections) g_liveEngine.ufnShowAllMaterialSections = obj;
          } else if (outerName == "SkeletalMeshComponent") {
            if (objName == "GetAnimInstance" && !g_liveEngine.ufnGetAnimInstance) g_liveEngine.ufnGetAnimInstance = obj;
            else if (objName == "GetPostProcessInstance" && !g_liveEngine.ufnGetPostProcessInstance) g_liveEngine.ufnGetPostProcessInstance = obj;
          } else if (outerName == "SceneComponent") {
            if (objName == "SetVisibility" && !g_liveEngine.ufnSetVisibility) g_liveEngine.ufnSetVisibility = obj;
            else if (objName == "IsVisible" && !g_liveEngine.ufnIsVisible) g_liveEngine.ufnIsVisible = obj;
          } else if (outerName == "Controller") {
            if (objName == "K2_GetPawn" && !g_liveEngine.ufnK2GetPawn) g_liveEngine.ufnK2GetPawn = obj;
            else if (objName == "IsLocalPlayerController" && !g_liveEngine.ufnIsLocalPlayerController) g_liveEngine.ufnIsLocalPlayerController = obj;
          } else if (outerName == "PlayerController") {
            if (objName == "GetViewTarget" && !g_liveEngine.ufnGetViewTarget) g_liveEngine.ufnGetViewTarget = obj;
          } else if (outerName == "Actor") {
            if (objName == "IsHidden" && !g_liveEngine.ufnActorIsHidden) g_liveEngine.ufnActorIsHidden = obj;
            else if (objName == "GetAttachParentActor" && !g_liveEngine.ufnGetAttachParentActor) g_liveEngine.ufnGetAttachParentActor = obj;
          } else if (outerName == "ActorComponent") {
            if (objName == "GetOwner" && !g_liveEngine.ufnGetOwner) g_liveEngine.ufnGetOwner = obj;
          } else if (outerName == "PrimitiveComponent" || outerName == "MeshComponent") {
            if (objName == "GetNumMaterials" && !g_liveEngine.ufnGetNumMaterials) g_liveEngine.ufnGetNumMaterials = obj;
            else if (objName == "GetMaterial" && !g_liveEngine.ufnGetMaterial) g_liveEngine.ufnGetMaterial = obj;
            else if (objName == "SetMaterial" && !g_liveEngine.ufnSetMaterial) g_liveEngine.ufnSetMaterial = obj;
            else if (objName == "CleanUpOverrideMaterials" && !g_liveEngine.ufnCleanUpOverrideMaterials) g_liveEngine.ufnCleanUpOverrideMaterials = obj;
            else if (objName == "WasRecentlyRendered" && !g_liveEngine.ufnWasRecentlyRendered) g_liveEngine.ufnWasRecentlyRendered = obj;
          }
        }
      }
    }
  }

  if (!g_liveEngine.clsPackage || !g_liveEngine.clsSkinnedAsset || !g_liveEngine.clsSkinnedMeshComponent ||
      !g_liveEngine.clsSkeletalMeshComponent || !g_liveEngine.clsMaterialInterface ||
      !g_liveEngine.clsTexture || !g_liveEngine.cdoSkeletalMeshComponent ||
      !g_liveEngine.ufnGetSkinnedAsset || !g_liveEngine.ufnSetSkinnedAssetAndUpdate ||
      !g_liveEngine.ufnGetNumMaterials || !g_liveEngine.ufnGetMaterial || !g_liveEngine.ufnSetMaterial) {
    outErr = "Missing required UE classes or UFunctions in GUObjectArray";
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }

  // Detect UStruct::SuperStruct offset
  for (size_t off = 0x28; off <= 0x80; off += 8) {
    uintptr_t val = 0;
    if (SafeCopyBytes(&val, g_liveEngine.clsSkeletalMeshComponent + off, sizeof(val), &cache) &&
        val == g_liveEngine.clsSkinnedMeshComponent) {
      g_liveEngine.superStructOffset = off;
      break;
    }
  }
  if (g_liveEngine.superStructOffset == 0 && g_liveEngine.clsSkeletalMesh) {
    for (size_t off = 0x28; off <= 0x80; off += 8) {
      uintptr_t val = 0;
      if (SafeCopyBytes(&val, g_liveEngine.clsSkeletalMesh + off, sizeof(val), &cache) &&
          val == g_liveEngine.clsSkinnedAsset) {
        g_liveEngine.superStructOffset = off;
        break;
      }
    }
  }
  if (g_liveEngine.superStructOffset == 0) {
    outErr = "Could not detect UStruct::SuperStruct offset";
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }

  // 5. Resolve UObject::ProcessEvent vtable slot from CallFunctionByNameWithArguments
#if defined(_M_X64) || defined(__x86_64__)
  uintptr_t vtblPkg = 0, vtblCdo = 0;
  SafeCopyBytes(&vtblPkg, g_liveEngine.clsPackage, sizeof(vtblPkg), &cache);
  SafeCopyBytes(&vtblCdo, g_liveEngine.cdoSkeletalMeshComponent, sizeof(vtblCdo), &cache);

  auto cbnXrefs = FindWideStringXrefs(
      rdataSecs, textSecs, L"CallFunctionByNameWithArguments: Not Parsed '%s'", false, true, &dataSecs);
  for (uintptr_t xr : cbnXrefs) {
    if (g_liveEngine.processEventSlot >= 0) break;
    auto bounds = LookupFunctionBounds(xr, baseAddr, imageSize);
    if (bounds.start == 0 || bounds.end <= bounds.start) continue;
    for (uintptr_t p = bounds.start; p + 7 <= bounds.end; ++p) {
      if (!IsRangeReadable(p, 7, &cache)) continue;
      const uint8_t* code = reinterpret_cast<const uint8_t*>(p);
      uint32_t disp = 0;
      bool candidate = false;
      if (code[0] == 0xFF && (code[1] >= 0x90 && code[1] <= 0x97) && code[1] != 0x94) {
        std::memcpy(&disp, code + 2, 4);
        candidate = true;
      } else if (code[0] == 0x41 && code[1] == 0xFF && (code[2] >= 0x90 && code[2] <= 0x97)) {
        std::memcpy(&disp, code + 3, 4);
        candidate = true;
      } else if (code[0] == 0xFF && code[1] == 0x94 && code[2] == 0x24) {
        std::memcpy(&disp, code + 3, 4);
        candidate = true;
      }
      if (!candidate || disp < 0x1C0 || disp > 0x2C0 || (disp % 8) != 0) continue;
      uintptr_t fn1 = 0, fn2 = 0;
      if (!SafeCopyBytes(&fn1, vtblPkg + disp, sizeof(fn1), &cache)) continue;
      if (!SafeCopyBytes(&fn2, vtblCdo + disp, sizeof(fn2), &cache)) continue;
      if (fn1 != 0 && fn1 == fn2 && IsAddrInExecSections(fn1, textSecs)) {
        g_liveEngine.processEventSlot = static_cast<int32_t>(disp / 8);
        break;
      }
    }
  }
#endif
  if (g_liveEngine.processEventSlot < 0) {
    outErr = "Could not resolve UObject::ProcessEvent vtable slot";
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }

  // Smoke-test ProcessEvent on CDO GetSkinnedAsset
  FnProcessEvent pe = GetObjectProcessEventFn(g_liveEngine.cdoSkeletalMeshComponent, &cache);
  if (!pe) {
    outErr = "Resolved ProcessEvent pointer outside executable sections";
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }
  struct GetSkinnedAssetParms { void* returnValue = nullptr; } testParms{};
  uint32_t sehCode = 0;
  SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(g_liveEngine.cdoSkeletalMeshComponent),
                          reinterpret_cast<void*>(g_liveEngine.ufnGetSkinnedAsset), &testParms, &sehCode);
  if (sehCode != 0) {
    std::ostringstream oss;
    oss << "ProcessEvent smoke test faulted (0x" << std::hex << sehCode << ")";
    outErr = oss.str();
    LogLine("[LiveRefresh] " + outErr);
    return false;
  }

  // Hook ProcessEvent so PostProcessAnimBlueprints (e.g. Alf_animbp_C) cannot undo user piece toggles.
  if (!g_processEventHooked.load()) {
    void ReapplyHiddenOverridesForComp(uintptr_t comp);
    (void)MH_Initialize();
    auto detour = +[](void* obj, void* ufunc, void* parms) -> void {
      if (!g_origProcessEvent) return;
      g_origProcessEvent(obj, ufunc, parms);
      if (t_inSilveriumPieceEnforce ||
          !g_hasActivePieceOverrides.load(std::memory_order_relaxed)) {
        return;
      }
      const uintptr_t objPtr = reinterpret_cast<uintptr_t>(obj);
      uintptr_t matchedComp = 0;
      for (size_t i = 0; i < kMaxWatchedAnimInsts; ++i) {
        const uintptr_t watched = g_watchedAnimInsts[i].load(std::memory_order_relaxed);
        if (watched == 0) break;
        if (watched == objPtr) {
          matchedComp = g_watchedAnimComps[i].load(std::memory_order_relaxed);
          break;
        }
      }
      if (matchedComp != 0) {
        t_inSilveriumPieceEnforce = true;
        ReapplyHiddenOverridesForComp(matchedComp);
        t_inSilveriumPieceEnforce = false;
      }
    };
    if (MH_CreateHook(
            reinterpret_cast<LPVOID>(pe),
            reinterpret_cast<LPVOID>(detour),
            reinterpret_cast<LPVOID*>(&g_origProcessEvent)) == MH_OK &&
        MH_EnableHook(reinterpret_cast<LPVOID>(pe)) == MH_OK) {
      g_processEventHooked.store(true);
      LogLine("[PieceEnforcer] Hooked UObject::ProcessEvent for AnimBP override persistence.");
    } else {
      g_origProcessEvent = nullptr;
      LogLine("[PieceEnforcer] Could not hook ProcessEvent (non-fatal).");
    }
  }

  // Only use a direct setter for the verified layout. Other builds (including Epic)
  // invoke the named UFunction via ProcessEvent instead of guessing a thunk slot.
  if (g_liveEngine.verifiedSp54Profile) {
    uintptr_t fnPtr = 0;
    if (SafeCopyBytes(&fnPtr, vtblCdo + kSp54SetSkinnedAssetVtblOffset, sizeof(fnPtr), &cache) &&
        IsAddrInExecSections(fnPtr, textSecs)) {
      g_liveEngine.setSkinnedAssetVtblSlot = static_cast<int32_t>(kSp54SetSkinnedAssetVtblOffset / sizeof(uintptr_t));
    }
  }

  g_liveEngine.ready = true;
  std::ostringstream readyLog;
  readyLog << "[LiveRefresh] Engine ready (" << (g_liveEngine.verifiedSp54Profile ? "sp54-profile" : "dynamic")
           << "): FNamePool=+0x" << std::hex << (g_liveEngine.fnamePoolAddr - baseAddr)
           << " GUObjectArray=+0x" << ((g_liveEngine.objObjectsAddr - 0x10) - baseAddr)
           << " Rename=+0x" << (reinterpret_cast<uintptr_t>(g_liveEngine.fnRename) - baseAddr)
           << " LoadPackage=+0x" << (reinterpret_cast<uintptr_t>(g_liveEngine.fnLoadPackage) - baseAddr)
           << " FlushAsync=+0x" << (reinterpret_cast<uintptr_t>(g_liveEngine.fnFlushAsync) - baseAddr)
           << " StaticFindObject=+0x" << (g_liveEngine.fnStaticFindObject ? (reinterpret_cast<uintptr_t>(g_liveEngine.fnStaticFindObject) - baseAddr) : 0)
           << std::dec << " ProcessEvent=vtbl[" << g_liveEngine.processEventSlot << "]"
           << " SuperOff=0x" << std::hex << g_liveEngine.superStructOffset
           << std::dec << " SetSkinnedSlot=" << g_liveEngine.setSkinnedAssetVtblSlot
           << " CleanOverrideUfn=" << (g_liveEngine.ufnCleanUpOverrideMaterials != 0 ? "yes" : "no");
  LogLine(readyLog.str());
  return true;
}

bool IsIgnoredPackagePrefix(const std::string& pkgName) {
  return pkgName.rfind("/Temp/", 0) == 0 ||
         pkgName.rfind("/Script/", 0) == 0 ||
         pkgName.rfind("/Engine/Transient", 0) == 0 ||
         pkgName.empty() || pkgName[0] != '/';
}

void ScanObjectRefsForOldSet(
    uintptr_t objAddr,
    size_t maxDirectOffset,
    const std::set<uintptr_t>& oldRenderObjs,
    std::vector<uintptr_t>& outMatches,
    ProbeRegionCache* cache) {
  for (size_t off = 0x28; off + sizeof(uintptr_t) <= maxDirectOffset; off += sizeof(uintptr_t)) {
    uintptr_t q = 0;
    if (!SafeCopyBytes(&q, objAddr + off, sizeof(q), cache)) continue;
    if (oldRenderObjs.count(q) > 0) {
      outMatches.push_back(objAddr);
      return;
    }
    if (off + 16 <= maxDirectOffset && q >= 0x10000 && (q & 7) == 0) {
      int32_t arrNum = 0, arrMax = 0;
      if (SafeCopyBytes(&arrNum, objAddr + off + 8, 4, cache) &&
          SafeCopyBytes(&arrMax, objAddr + off + 12, 4, cache) &&
          arrNum > 0 && arrNum <= arrMax && arrMax <= 256) {
        size_t maxBytes = std::min<size_t>(static_cast<size_t>(arrNum) * 64, 4096);
        for (size_t ao = 0; ao + sizeof(uintptr_t) <= maxBytes; ao += sizeof(uintptr_t)) {
          uintptr_t aq = 0;
          if (!SafeCopyBytes(&aq, q + ao, sizeof(aq), cache)) break;
          if (oldRenderObjs.count(aq) > 0) {
            outMatches.push_back(objAddr);
            return;
          }
        }
      }
    }
  }
}

bool IsTempPackageObject(uintptr_t obj, ProbeRegionCache* cache) {
  uintptr_t outerPkg = GetOutermostPackage(obj, cache);
  if (!outerPkg) return false;
  uint32_t compIdx = 0;
  if (!SafeCopyBytes(&compIdx, outerPkg + 0x18, sizeof(compIdx), cache)) return false;
  char nameBuf[128]{};
  if (!ResolveFNameFromPool(g_liveEngine.fnamePoolAddr, compIdx, nameBuf, sizeof(nameBuf), cache)) {
    return false;
  }
  return std::strncmp(nameBuf, "/Temp/", 6) == 0;
}

uintptr_t GetSkeletalMeshSlotMaterial(uintptr_t meshObj, int32_t slot, ProbeRegionCache* cache) {
  if (!g_liveEngine.verifiedSp54Profile || meshObj < 0x10000 || slot < 0) return 0;
  uintptr_t arrData = 0;
  int32_t arrNum = 0, arrMax = 0;
  if (!SafeCopyBytes(&arrData, meshObj + kSp54SkeletalMeshMaterialsOffset, sizeof(arrData), cache) ||
      !SafeCopyBytes(&arrNum, meshObj + kSp54SkeletalMeshMaterialsOffset + 8, sizeof(arrNum), cache) ||
      !SafeCopyBytes(&arrMax, meshObj + kSp54SkeletalMeshMaterialsOffset + 12, sizeof(arrMax), cache)) {
    return 0;
  }
  if (arrNum <= 0 || slot >= arrNum || arrNum > arrMax || arrMax > 256 ||
      arrData < 0x10000 || (arrData & 7) != 0) {
    return 0;
  }
  uintptr_t matPtr = 0;
  if (!SafeCopyBytes(&matPtr, arrData + static_cast<size_t>(slot) * kSp54SkeletalMaterialStride,
                     sizeof(matPtr), cache)) {
    return 0;
  }
  if (matPtr >= 0x10000 && IsObjectA(matPtr, g_liveEngine.clsMaterialInterface, cache)) {
    return matPtr;
  }
  return 0;
}

bool MaterialUsesDiscardedAsset(
    uintptr_t matObj,
    const std::set<uintptr_t>* oldRenderObjs,
    uintptr_t* outMatchedOldObj,
    ProbeRegionCache* cache) {
  if (outMatchedOldObj) *outMatchedOldObj = 0;
  uintptr_t cur = matObj;
  for (int hop = 0; hop < 16 && cur >= 0x10000; ++hop) {
    if (oldRenderObjs && oldRenderObjs->count(cur) > 0) {
      if (outMatchedOldObj) *outMatchedOldObj = cur;
      return true;
    }
    if (IsTempPackageObject(cur, cache)) {
      return true;
    }
    if (!g_liveEngine.verifiedSp54Profile || !g_liveEngine.clsMaterialInstance ||
        !IsObjectA(cur, g_liveEngine.clsMaterialInstance, cache)) {
      break;
    }
    uintptr_t texData = 0;
    int32_t texNum = 0, texMax = 0;
    if (SafeCopyBytes(&texData, cur + kSp54MatInstanceTexParamsOffset, sizeof(texData), cache) &&
        SafeCopyBytes(&texNum, cur + kSp54MatInstanceTexParamsOffset + 8, sizeof(texNum), cache) &&
        SafeCopyBytes(&texMax, cur + kSp54MatInstanceTexParamsOffset + 12, sizeof(texMax), cache) &&
        texNum > 0 && texNum <= texMax && texMax <= 256 &&
        texData >= 0x10000 && (texData & 7) == 0 &&
        IsRangeReadable(texData, static_cast<size_t>(texNum) * kSp54TexParamStride, cache)) {
      for (int32_t t = 0; t < texNum; ++t) {
        uintptr_t texPtr = 0;
        uintptr_t texAddr = texData + static_cast<size_t>(t) * kSp54TexParamStride + kSp54TexParamValueOffset;
        if (SafeCopyBytes(&texPtr, texAddr, sizeof(texPtr), cache) && texPtr >= 0x10000) {
          if (oldRenderObjs && oldRenderObjs->count(texPtr) > 0) {
            if (outMatchedOldObj) *outMatchedOldObj = texPtr;
            return true;
          }
          if (IsTempPackageObject(texPtr, cache)) {
            return true;
          }
        }
      }
    }
    uintptr_t parentPtr = 0;
    if (!SafeCopyBytes(&parentPtr, cur + kSp54MatInstanceParentOffset, sizeof(parentPtr), cache) ||
        parentPtr == cur) {
      break;
    }
    cur = parentPtr;
  }
  return false;
}

void RunLateMaterialRepairOnGameThread(HWND hwnd) {
  if (!g_liveEngine.ready || g_lateCheckComps.empty()) {
    g_lateCheckComps.clear();
    g_lateCheckTicksLeft = 0;
    if (hwnd && IsWindow(hwnd)) KillTimer(hwnd, kSilveriumLateCheckTimerId);
    return;
  }

  ProbeRegionCache cache{};
  int repaired = 0;
  struct GetNumMaterialsParms { int32_t returnValue = 0; };
  struct GetMaterialParms { int32_t elementIndex = 0; uint32_t pad = 0; void* returnValue = nullptr; };
  struct SetMaterialParms { int32_t elementIndex = 0; uint32_t pad = 0; void* material = nullptr; };
  struct GetSkinnedAssetParms { void* returnValue = nullptr; };

  for (auto it = g_lateCheckComps.begin(); it != g_lateCheckComps.end();) {
    uintptr_t comp = it->first;
    uintptr_t expectedMesh = it->second;
    if (!IsRangeReadable(comp, 0x610, &cache)) {
      it = g_lateCheckComps.erase(it);
      continue;
    }
    FnProcessEvent pe = GetObjectProcessEventFn(comp, &cache);
    if (!pe) {
      it = g_lateCheckComps.erase(it);
      continue;
    }
    uint32_t seh = 0;
    GetSkinnedAssetParms gm{};
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnGetSkinnedAsset), &gm, &seh);
    if (seh != 0 || reinterpret_cast<uintptr_t>(gm.returnValue) != expectedMesh) {
      ++it;
      continue;
    }

    GetNumMaterialsParms nm{};
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnGetNumMaterials), &nm, &seh);
    int32_t count = (seh == 0) ? std::max<int32_t>(0, std::min<int32_t>(nm.returnValue, 128)) : 0;
    for (int32_t s = 0; s < count; ++s) {
      GetMaterialParms mp{s, 0, nullptr};
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnGetMaterial), &mp, &seh);
      if (seh != 0 || mp.returnValue == nullptr) continue;
      uintptr_t nowMat = reinterpret_cast<uintptr_t>(mp.returnValue);
      if (!MaterialUsesDiscardedAsset(nowMat, nullptr, nullptr, &cache)) continue;
      uintptr_t cleanMat = GetSkeletalMeshSlotMaterial(expectedMesh, s, &cache);
      SetMaterialParms sm{s, 0, reinterpret_cast<void*>(cleanMat)};
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnSetMaterial), &sm, &seh);
      if (seh == 0) ++repaired;
    }
    ++it;
  }

  if (repaired > 0) {
    LogLine("[LiveRefreshLate] Repaired " + std::to_string(repaired) + " late-bound material slot(s)");
  }
  --g_lateCheckTicksLeft;
  if (g_lateCheckTicksLeft <= 0 || g_lateCheckComps.empty()) {
    g_lateCheckComps.clear();
    g_lateCheckTicksLeft = 0;
    if (hwnd && IsWindow(hwnd)) KillTimer(hwnd, kSilveriumLateCheckTimerId);
  }
}

static bool IsModOnlyAssetPath(const std::wstring& pkgPathLower) {
  return pkgPathLower.rfind(L"/game/mods/", 0) == 0 ||
         pkgPathLower.find(L"/mod/") != std::wstring::npos ||
         pkgPathLower.find(L"/mods/") != std::wstring::npos;
}

static bool IsModUiTexturePath(const std::wstring& pkgPathLower) {
  if (pkgPathLower.rfind(L"/game/mods/", 0) != 0) return false;
  return pkgPathLower.find(L"/pictures/") != std::wstring::npos ||
         pkgPathLower.find(L"/ui/") != std::wstring::npos ||
         pkgPathLower.find(L"/widget/") != std::wstring::npos ||
         pkgPathLower.find(L"/icons/") != std::wstring::npos ||
         pkgPathLower.find(L"/hud/") != std::wstring::npos;
}

static bool IsPrimaryCharacterMeshComp(uintptr_t comp, ProbeRegionCache* cache) {
  std::string name;
  if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, comp, name, cache)) {
    return false;
  }
  for (char& c : name) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + ('a' - 'A'));
  }
  return name == "charactermesh0" ||
         name == "mesh" ||
         name == "rolemesh" ||
         name == "bodymesh" ||
         name.find("charactermesh") != std::string::npos;
}

LiveRefreshResult ExecuteLivePackageRefresh(const std::set<uint64_t>& targetPkgIds) {
  LiveRefreshResult result{};
  result.attempted = true;

  if (targetPkgIds.empty()) {
    result.ok = true;
    return result;
  }

  g_lateCheckComps.clear();
  g_lateCheckTicksLeft = 0;
  if (g_gameHwnd && IsWindow(g_gameHwnd)) {
    KillTimer(g_gameHwnd, kSilveriumLateCheckTimerId);
  }

  LARGE_INTEGER qpcFreq{}, qpcStart{}, qpcInitDone{}, qpcWalkDone{}, qpcReloadDone{}, qpcEnd{};
  QueryPerformanceFrequency(&qpcFreq);
  QueryPerformanceCounter(&qpcStart);
  auto msBetween = [&](const LARGE_INTEGER& a, const LARGE_INTEGER& b) -> double {
    return (qpcFreq.QuadPart > 0)
               ? (static_cast<double>(b.QuadPart - a.QuadPart) * 1000.0 / static_cast<double>(qpcFreq.QuadPart))
               : 0.0;
  };

  std::string initErr;
  if (!EnsureLiveRefreshEngineReady(initErr)) {
    result.ok = false;
    result.error = initErr;
    return result;
  }
  QueryPerformanceCounter(&qpcInitDone);

  ProbeRegionCache cache{};
  uintptr_t chunksPtr = 0;
  int32_t numElements = 0;
  if (!SafeCopyBytes(&chunksPtr, g_liveEngine.objObjectsAddr, sizeof(chunksPtr), &cache) ||
      !SafeCopyBytes(&numElements, g_liveEngine.objObjectsAddr + 0x14, sizeof(numElements), &cache) ||
      chunksPtr < 0x10000 || numElements <= 0) {
    result.ok = false;
    result.error = "Invalid GUObjectArray state";
    return result;
  }

  enum class PkgKind { Texture = 0, Material = 1, Mesh = 2, Unknown = 3 };
  struct PkgInfo {
    uintptr_t ptr = 0;
    std::string origPath;
    std::wstring origPathWide;
    uint64_t pkgId = 0;
    PkgKind kind = PkgKind::Unknown;
    bool ignored = false;
    bool hasNonRenderExport = false;
    std::vector<uintptr_t> renderExports;
  };
  struct OldRenderObjInfo {
    std::wstring origPkgPathLower;
    std::string origObjNameLower;
  };

  constexpr uint8_t kClsPackage = 1u << 0;
  constexpr uint8_t kClsSkinnedComp = 1u << 1;
  constexpr uint8_t kClsTexture = 1u << 2;
  constexpr uint8_t kClsMatInterface = 1u << 3;
  constexpr uint8_t kClsMatInstance = 1u << 4;
  constexpr uint8_t kClsSkinnedAsset = 1u << 5;
  constexpr uint8_t kClsAllowedMeta = 1u << 6;
  constexpr uint8_t kClsSpmiMgr = 1u << 7;

  std::unordered_map<uintptr_t, uint8_t> classFlagCache;
  classFlagCache.reserve(4096);
  char clsBaseName[192]{};
  auto getClassFlags = [&](uintptr_t cls) -> uint8_t {
    if (cls < 0x10000) return 0;
    auto it = classFlagCache.find(cls);
    if (it != classFlagCache.end()) return it->second;
    uint8_t flags = 0;
    uint32_t clsNameIdx = 0;
    if (SafeCopyBytes(&clsNameIdx, cls + 0x18, sizeof(clsNameIdx), &cache) &&
        ResolveFNameFromPool(g_liveEngine.fnamePoolAddr, clsNameIdx, clsBaseName, sizeof(clsBaseName), &cache)) {
      if (std::strcmp(clsBaseName, "SPMIEffectManager") == 0) flags |= kClsSpmiMgr;
    }
    uintptr_t cur = cls;
    for (int hop = 0; hop < 16 && cur >= 0x10000; ++hop) {
      if (cur == g_liveEngine.clsPackage) flags |= kClsPackage;
      if (cur == g_liveEngine.clsSkinnedMeshComponent) flags |= kClsSkinnedComp;
      if (cur == g_liveEngine.clsTexture) flags |= kClsTexture;
      if (cur == g_liveEngine.clsMaterialInterface) flags |= kClsMatInterface;
      if (cur == g_liveEngine.clsMaterialInstance) flags |= kClsMatInstance;
      if (cur == g_liveEngine.clsSkinnedAsset) flags |= kClsSkinnedAsset;
      if ((g_liveEngine.clsSkeleton && cur == g_liveEngine.clsSkeleton) ||
          (g_liveEngine.clsPhysicsAsset && cur == g_liveEngine.clsPhysicsAsset) ||
          (g_liveEngine.clsMetaData && cur == g_liveEngine.clsMetaData)) {
        flags |= kClsAllowedMeta;
      }
      if (g_liveEngine.superStructOffset == 0) break;
      uintptr_t next = 0;
      if (!SafeCopyBytes(&next, cur + g_liveEngine.superStructOffset, sizeof(next), &cache)) break;
      cur = next;
    }
    classFlagCache.emplace(cls, flags);
    return flags;
  };

  std::unordered_map<uintptr_t, PkgInfo> pkgByPtr;
  pkgByPtr.reserve(16384);
  std::vector<std::pair<uintptr_t, uintptr_t>> matObjs;   // (obj, outerPkg)
  std::vector<std::pair<uintptr_t, uintptr_t>> meshObjs;  // (obj, outerPkg)
  std::vector<uintptr_t> skinnedComps;
  std::vector<uintptr_t> spmiManagers;
  int clearedOverrides = 0;
  int updatedSpmiMats = 0;

  int32_t numChunks = (numElements + 65535) / 65536;
  for (int32_t c = 0; c < numChunks; ++c) {
    uintptr_t chunkPtr = 0;
    if (!SafeCopyBytes(&chunkPtr, chunksPtr + static_cast<size_t>(c) * sizeof(uintptr_t), sizeof(chunkPtr), &cache) ||
        chunkPtr < 0x10000) {
      continue;
    }
    int32_t count = std::min<int32_t>(65536, numElements - c * 65536);
    for (int32_t i = 0; i < count; ++i) {
      uintptr_t itemAddr = chunkPtr + static_cast<size_t>(i) * g_liveEngine.itemStride;
      uintptr_t obj = 0;
      uint32_t itemFlags = 0;
      if (!SafeCopyBytes(&obj, itemAddr, sizeof(obj), &cache) || obj < 0x10000) continue;
      if (SafeCopyBytes(&itemFlags, itemAddr + 8, sizeof(itemFlags), &cache) &&
          (itemFlags & 0x60000000u) != 0) {
        continue;
      }
      uint32_t objFlags = 0;
      if (!SafeCopyBytes(&objFlags, obj + 0x08, sizeof(objFlags), &cache) ||
          (objFlags & 0x40000000u) != 0) {
        continue;
      }

      uintptr_t cls = 0;
      if (!SafeCopyBytes(&cls, obj + 0x10, sizeof(cls), &cache) || cls < 0x10000) continue;
      uint8_t cflags = getClassFlags(cls);
      if ((cflags & kClsSpmiMgr) && (objFlags & 0x10u) == 0) {
        spmiManagers.push_back(obj);
      }

      uintptr_t directOuter = 0;
      SafeCopyBytes(&directOuter, obj + 0x20, sizeof(directOuter), &cache);
      uintptr_t outerPkg = (directOuter == 0) ? obj : GetOutermostPackage(obj, &cache);
      if (!outerPkg) continue;

      if ((cflags & kClsSkinnedComp) && (objFlags & 0x10u) == 0) {
        skinnedComps.push_back(obj);
      }

      auto emplaceRes = pkgByPtr.try_emplace(outerPkg);
      PkgInfo& info = emplaceRes.first->second;
      if (emplaceRes.second) {
        info.ptr = outerPkg;
        if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, outerPkg, info.origPath, &cache) ||
            IsIgnoredPackagePrefix(info.origPath)) {
          info.ignored = true;
        } else {
          info.origPathWide = Utf8ToWide(info.origPath);
          info.pkgId = ComputeUePackageId(info.origPathWide);
        }
      }
      if (info.ignored) continue;
      if (obj == outerPkg && (cflags & kClsPackage)) continue;

      // Only top-level exports directly owned by the package define reload safety.
      if (directOuter != outerPkg) continue;

      bool isTex = (cflags & kClsTexture) != 0;
      bool isMat = !isTex && (cflags & kClsMatInterface) != 0;
      bool isMesh = !isTex && !isMat && (cflags & kClsSkinnedAsset) != 0;
      bool isAllowedMeta = isTex || isMat || isMesh || ((cflags & kClsAllowedMeta) != 0);
      if (!isAllowedMeta) {
        info.hasNonRenderExport = true;
      }
      if (isTex) {
        if (info.kind == PkgKind::Unknown) info.kind = PkgKind::Texture;
        info.renderExports.push_back(obj);
      } else if (isMat) {
        if (info.kind != PkgKind::Mesh) info.kind = PkgKind::Material;
        info.renderExports.push_back(obj);
        matObjs.push_back({obj, outerPkg});
      } else if (isMesh) {
        info.kind = PkgKind::Mesh;
        info.renderExports.push_back(obj);
        meshObjs.push_back({obj, outerPkg});
      }
    }
  }
  QueryPerformanceCounter(&qpcWalkDone);

  // Prune stale hidden mod-only component records, piece-slot overrides, and vanilla mesh memos
  std::set<uintptr_t> liveSkinnedSet(skinnedComps.begin(), skinnedComps.end());
  for (auto it = g_hiddenModOnlyComps.begin(); it != g_hiddenModOnlyComps.end();) {
    if (liveSkinnedSet.count(it->first) == 0) {
      it = g_hiddenModOnlyComps.erase(it);
    } else {
      ++it;
    }
  }
  {
    std::lock_guard<std::mutex> pLock(g_pieceOverrideMutex);
    for (auto it = g_hiddenPieceSlots.begin(); it != g_hiddenPieceSlots.end();) {
      if (liveSkinnedSet.count(it->first) == 0) {
        it = g_hiddenPieceSlots.erase(it);
      } else {
        ++it;
      }
    }
    for (auto it = g_hiddenPieceComps.begin(); it != g_hiddenPieceComps.end();) {
      if (liveSkinnedSet.count(*it) == 0) {
        it = g_hiddenPieceComps.erase(it);
      } else {
        ++it;
      }
    }
    for (size_t i = 0; i < kMaxWatchedAnimInsts; ++i) {
      g_watchedAnimInsts[i].store(0, std::memory_order_relaxed);
      g_watchedAnimComps[i].store(0, std::memory_order_relaxed);
    }
    g_hasActivePieceOverrides.store(
        !g_hiddenPieceSlots.empty() || !g_hiddenPieceComps.empty(),
        std::memory_order_release);
  }
  g_lastScannedComps.clear();
  g_cachedLocalPc = 0;
  for (auto it = g_compVanillaMesh.begin(); it != g_compVanillaMesh.end();) {
    if (liveSkinnedSet.count(it->first) == 0) {
      it = g_compVanillaMesh.erase(it);
    } else {
      ++it;
    }
  }
  std::vector<std::pair<uintptr_t, std::wstring>> hiddenToRestore;
  std::set<std::wstring> hiddenRestorePaths;
  for (const auto& kv : g_hiddenModOnlyComps) {
    if (targetPkgIds.count(ComputeUePackageId(kv.second)) > 0) {
      hiddenToRestore.push_back(kv);
      hiddenRestorePaths.insert(kv.second);
    }
  }

  // Seed ReloadPkgs from targetPkgIds
  std::set<uintptr_t> reloadPkgSet;
  std::set<uintptr_t> oldRenderObjs;
  std::map<uintptr_t, OldRenderObjInfo> oldObjMeta;
  int matchedIdsCount = 0;
  int skippedNonRenderCount = 0;

  auto addPkgToReload = [&](const PkgInfo& p) {
    if (reloadPkgSet.count(p.ptr) > 0) return;
    reloadPkgSet.insert(p.ptr);
    std::wstring pkgLow = ToLowerWide(p.origPathWide);
    for (uintptr_t ex : p.renderExports) {
      oldRenderObjs.insert(ex);
      std::string exName;
      if (ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, ex, exName, &cache)) {
        std::string exLow = exName;
        for (char& ch : exLow) {
          if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + ('a' - 'A'));
        }
        oldObjMeta[ex] = OldRenderObjInfo{pkgLow, exLow};
      } else {
        oldObjMeta[ex] = OldRenderObjInfo{pkgLow, ""};
      }
    }
  };

  for (const auto& kv : pkgByPtr) {
    const auto& p = kv.second;
    if (p.ignored || targetPkgIds.count(p.pkgId) == 0) continue;
    ++matchedIdsCount;
    if (p.renderExports.empty() || p.hasNonRenderExport) {
      ++skippedNonRenderCount;
      continue;
    }
    if (p.kind == PkgKind::Texture && IsModUiTexturePath(ToLowerWide(p.origPathWide))) {
      ++skippedNonRenderCount;
      continue;
    }
    addPkgToReload(p);
  }

  if (reloadPkgSet.empty() && hiddenRestorePaths.empty()) {
    QueryPerformanceCounter(&qpcEnd);
    result.ok = true;
    std::ostringstream oss;
    oss << "[LiveRefresh] seedIds=" << targetPkgIds.size()
        << " matched=" << matchedIdsCount
        << " skipped=" << skippedNonRenderCount
        << " resident=0 totalMs=" << static_cast<int>(msBetween(qpcStart, qpcEnd) + 0.5)
        << " (init=" << static_cast<int>(msBetween(qpcStart, qpcInitDone) + 0.5)
        << " walk=" << static_cast<int>(msBetween(qpcInitDone, qpcWalkDone) + 0.5) << ")";
    LogLine(oss.str());
    return result;
  }

  // Transitive expansion: 2 passes over Materials, 1 pass over Meshes
  for (int pass = 0; pass < 2; ++pass) {
    std::vector<uintptr_t> matchedMats;
    for (const auto& pair : matObjs) {
      if (reloadPkgSet.count(pair.second) > 0) continue;
      auto pit = pkgByPtr.find(pair.second);
      if (pit == pkgByPtr.end() || pit->second.ignored || pit->second.hasNonRenderExport) continue;
      ScanObjectRefsForOldSet(pair.first, 0x380, oldRenderObjs, matchedMats, &cache);
    }
    if (matchedMats.empty()) break;
    for (uintptr_t mObj : matchedMats) {
      for (const auto& pair : matObjs) {
        if (pair.first == mObj) {
          addPkgToReload(pkgByPtr[pair.second]);
          break;
        }
      }
    }
  }
  {
    std::vector<uintptr_t> matchedMeshes;
    for (const auto& pair : meshObjs) {
      if (reloadPkgSet.count(pair.second) > 0) continue;
      auto pit = pkgByPtr.find(pair.second);
      if (pit == pkgByPtr.end() || pit->second.ignored || pit->second.hasNonRenderExport) continue;
      ScanObjectRefsForOldSet(pair.first, 0x400, oldRenderObjs, matchedMeshes, &cache);
    }
    for (uintptr_t meshObj : matchedMeshes) {
      for (const auto& pair : meshObjs) {
        if (pair.first == meshObj) {
          addPkgToReload(pkgByPtr[pair.second]);
          break;
        }
      }
    }
  }

  // Snapshot live SkinnedMeshComponents before renaming
  struct MatSlotSnap {
    int32_t slot = 0;
    std::wstring origPkgPathLower;
    std::string origObjNameLower;
  };
  struct CompSnap {
    uintptr_t comp = 0;
    bool swapMesh = false;
    bool isHiddenRestore = false;
    std::wstring meshOrigPkgPathLower;
    std::string meshOrigObjNameLower;
    std::vector<MatSlotSnap> matSlots;
  };
  std::vector<CompSnap> compSnaps;

  for (const auto& hkv : hiddenToRestore) {
    CompSnap hsnap{};
    hsnap.comp = hkv.first;
    hsnap.swapMesh = true;
    hsnap.isHiddenRestore = true;
    hsnap.meshOrigPkgPathLower = hkv.second;
    compSnaps.push_back(std::move(hsnap));
  }

  struct GetNumMaterialsParms { int32_t returnValue = 0; };
  struct GetMaterialParms { int32_t elementIndex = 0; uint32_t pad = 0; void* returnValue = nullptr; };
  struct SetMaterialParms { int32_t elementIndex = 0; uint32_t pad = 0; void* material = nullptr; };
  struct GetSkinnedAssetParms { void* returnValue = nullptr; };
  struct SetSkinnedAssetParms { void* newMesh = nullptr; bool bReinitPose = false; uint8_t pad[7]{}; };

  for (uintptr_t comp : skinnedComps) {
    FnProcessEvent pe = GetObjectProcessEventFn(comp, &cache);
    if (!pe) continue;
    CompSnap snap{};
    snap.comp = comp;
    uint32_t seh = 0;

    GetSkinnedAssetParms gm{};
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnGetSkinnedAsset), &gm, &seh);
    if (seh == 0 && gm.returnValue != nullptr) {
      uintptr_t curMesh = reinterpret_cast<uintptr_t>(gm.returnValue);
      uintptr_t curOuterPkg = GetOutermostPackage(curMesh, &cache);
      if (curOuterPkg >= 0x10000) {
        std::string curPkgName;
        if (ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, curOuterPkg, curPkgName, &cache)) {
          std::wstring curPkgLow = ToLowerWide(Utf8ToWide(curPkgName));
          if (curPkgLow.rfind(L"/game/", 0) == 0 &&
              curPkgLow.rfind(L"/temp/", 0) != 0 &&
              !IsModOnlyAssetPath(curPkgLow)) {
            std::string curObjLow;
            if (ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, curMesh, curObjLow, &cache)) {
              for (char& ch : curObjLow) {
                if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + ('a' - 'A'));
              }
            }
            g_compVanillaMesh[comp] = VanillaMeshMemo{curPkgLow, curObjLow};
          }
        }
      }
      auto mit = oldObjMeta.find(curMesh);
      if (mit != oldObjMeta.end()) {
        snap.swapMesh = true;
        snap.meshOrigPkgPathLower = mit->second.origPkgPathLower;
        snap.meshOrigObjNameLower = mit->second.origObjNameLower;
      }
    } else if (seh == 0 && gm.returnValue == nullptr) {
      auto vit = g_compVanillaMesh.find(comp);
      if (vit != g_compVanillaMesh.end() && !vit->second.pkgPathLower.empty()) {
        snap.swapMesh = true;
        snap.isHiddenRestore = true;
        snap.meshOrigPkgPathLower = vit->second.pkgPathLower;
        snap.meshOrigObjNameLower = vit->second.objNameLower;
        hiddenRestorePaths.insert(vit->second.pkgPathLower);
      }
    }

    GetNumMaterialsParms nm{};
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnGetNumMaterials), &nm, &seh);
    int32_t count = (seh == 0) ? std::max<int32_t>(0, std::min<int32_t>(nm.returnValue, 128)) : 0;
    for (int32_t s = 0; s < count; ++s) {
      GetMaterialParms mp{s, 0, nullptr};
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnGetMaterial), &mp, &seh);
      if (seh == 0 && mp.returnValue != nullptr) {
        uintptr_t curMat = reinterpret_cast<uintptr_t>(mp.returnValue);
        uintptr_t matchedOld = 0;
        if (MaterialUsesDiscardedAsset(curMat, &oldRenderObjs, &matchedOld, &cache)) {
          auto mit = oldObjMeta.find(matchedOld != 0 ? matchedOld : curMat);
          if (mit != oldObjMeta.end()) {
            snap.matSlots.push_back({s, mit->second.origPkgPathLower, mit->second.origObjNameLower});
          } else {
            snap.matSlots.push_back({s, L"", ""});
          }
        }
      }
    }

    if (snap.swapMesh || !snap.matSlots.empty()) {
      compSnaps.push_back(std::move(snap));
    }
  }

  // Sort reload packages: Texture -> Material -> Mesh
  std::vector<PkgInfo> reloadList;
  reloadList.reserve(reloadPkgSet.size());
  for (uintptr_t pPtr : reloadPkgSet) {
    reloadList.push_back(pkgByPtr[pPtr]);
  }
  std::sort(reloadList.begin(), reloadList.end(), [](const PkgInfo& a, const PkgInfo& b) {
    return static_cast<int>(a.kind) < static_cast<int>(b.kind);
  });

  // Flush -> Rename -> Reload -> Flush
  uint32_t sehCode = 0;
  SafeCallFlushAsyncLoadingSeh(g_liveEngine.fnFlushAsync, &sehCode);

  std::vector<PkgInfo> renamedList;
  renamedList.reserve(reloadList.size());
  for (const auto& p : reloadList) {
    std::wstring tempName = L"/Temp/SilveriumOld_" + std::to_wstring(g_renameCounter.fetch_add(1));
    bool renOk = false;
    SafeCallRenameSeh(g_liveEngine.fnRename, reinterpret_cast<void*>(p.ptr), tempName.c_str(), 0x35u, &renOk, &sehCode);
    if (sehCode == 0 && renOk) {
      ++result.renamedPackages;
      renamedList.push_back(p);
    }
  }

  std::map<std::wstring, uintptr_t> reloadedPkgByPath;
  bool loggedLoadFailure = false;
  for (const auto& p : renamedList) {
    void* newPkg = nullptr;
    SafeCallLoadPackageSeh(g_liveEngine.fnLoadPackage, p.origPathWide.c_str(), &newPkg, &sehCode);
    if (sehCode == 0 && newPkg != nullptr) {
      reloadedPkgByPath[ToLowerWide(p.origPathWide)] = reinterpret_cast<uintptr_t>(newPkg);
      ++result.reloadedPackages;
    } else if (!loggedLoadFailure) {
      loggedLoadFailure = true;
      std::ostringstream failure;
      failure << "[LiveRefresh] LoadPackage failed for " << p.origPath << " SEH=0x" << std::hex << sehCode;
      LogLine(failure.str());
    }
  }
  for (const auto& hPath : hiddenRestorePaths) {
    if (reloadedPkgByPath.count(hPath) > 0) continue;
    void* newPkg = nullptr;
    SafeCallLoadPackageSeh(g_liveEngine.fnLoadPackage, hPath.c_str(), &newPkg, &sehCode);
    if (sehCode == 0 && newPkg != nullptr) {
      reloadedPkgByPath[hPath] = reinterpret_cast<uintptr_t>(newPkg);
      ++result.reloadedPackages;
    }
  }

  SafeCallFlushAsyncLoadingSeh(g_liveEngine.fnFlushAsync, &sehCode);
  QueryPerformanceCounter(&qpcReloadDone);

  // Build lookup map of newly loaded SkinnedAssets, MaterialInterfaces, and Textures
  std::unordered_map<uintptr_t, std::wstring> reloadedPtrToPath;
  for (const auto& kv : reloadedPkgByPath) {
    reloadedPtrToPath[kv.second] = kv.first;
  }

  struct NewExports {
    std::map<std::string, uintptr_t> meshesByName;
    uintptr_t firstMesh = 0;
    std::map<std::string, uintptr_t> matsByName;
    uintptr_t firstMat = 0;
    std::map<std::string, uintptr_t> texsByName;
    uintptr_t firstTex = 0;
  };
  std::map<std::wstring, NewExports> newExportsByPkg;

  if (!reloadedPtrToPath.empty() &&
      SafeCopyBytes(&chunksPtr, g_liveEngine.objObjectsAddr, sizeof(chunksPtr), &cache) &&
      SafeCopyBytes(&numElements, g_liveEngine.objObjectsAddr + 0x14, sizeof(numElements), &cache) &&
      chunksPtr >= 0x10000 && numElements > 0) {
    numChunks = (numElements + 65535) / 65536;
    for (int32_t c = 0; c < numChunks; ++c) {
      uintptr_t chunkPtr = 0;
      if (!SafeCopyBytes(&chunkPtr, chunksPtr + static_cast<size_t>(c) * sizeof(uintptr_t), sizeof(chunkPtr), &cache) ||
          chunkPtr < 0x10000) {
        continue;
      }
      int32_t count = std::min<int32_t>(65536, numElements - c * 65536);
      for (int32_t i = 0; i < count; ++i) {
        uintptr_t obj = 0;
        if (!SafeCopyBytes(&obj, chunkPtr + static_cast<size_t>(i) * g_liveEngine.itemStride, sizeof(obj), &cache) ||
            obj < 0x10000) {
          continue;
        }
        uintptr_t directOuter = 0;
        if (!SafeCopyBytes(&directOuter, obj + 0x20, sizeof(directOuter), &cache)) continue;
        auto rit = reloadedPtrToPath.find(directOuter);
        if (rit == reloadedPtrToPath.end()) continue;

        uint32_t objFlags = 0;
        if (!SafeCopyBytes(&objFlags, obj + 0x08, sizeof(objFlags), &cache) ||
            (objFlags & 0x40000000u) != 0) {
          continue;
        }
        uintptr_t cls = 0;
        if (!SafeCopyBytes(&cls, obj + 0x10, sizeof(cls), &cache) || cls < 0x10000) continue;
        uint8_t cflags = getClassFlags(cls);
        bool isTex = (cflags & kClsTexture) != 0;
        bool isMat = !isTex && (cflags & kClsMatInterface) != 0;
        bool isMesh = !isTex && !isMat && (cflags & kClsSkinnedAsset) != 0;
        if (!isTex && !isMat && !isMesh) continue;

        auto& bucket = newExportsByPkg[rit->second];
        std::string exName;
        if (ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, obj, exName, &cache)) {
          for (char& ch : exName) {
            if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + ('a' - 'A'));
          }
        }
        if (isMesh) {
          if (!bucket.firstMesh) bucket.firstMesh = obj;
          if (!exName.empty()) bucket.meshesByName[exName] = obj;
        } else if (isMat) {
          if (!bucket.firstMat) bucket.firstMat = obj;
          if (!exName.empty()) bucket.matsByName[exName] = obj;
        } else {
          if (!bucket.firstTex) bucket.firstTex = obj;
          if (!exName.empty()) bucket.texsByName[exName] = obj;
        }
      }
    }
  }

  auto findReloadedMatForOld = [&](uintptr_t oldMat) -> uintptr_t {
    auto mit = oldObjMeta.find(oldMat);
    if (mit == oldObjMeta.end() || mit->second.origPkgPathLower.empty()) return 0;
    auto bit = newExportsByPkg.find(mit->second.origPkgPathLower);
    if (bit == newExportsByPkg.end()) return 0;
    auto nit = bit->second.matsByName.find(mit->second.origObjNameLower);
    return (nit != bit->second.matsByName.end()) ? nit->second : bit->second.firstMat;
  };

  auto clearComponentOverrideMaterials = [&](uintptr_t comp, FnProcessEvent pe) {
    if (!g_liveEngine.verifiedSp54Profile && g_liveEngine.ufnCleanUpOverrideMaterials == 0) return;
    uintptr_t arrData = 0;
    int32_t arrNum = 0, arrMax = 0;
    if (!SafeCopyBytes(&arrData, comp + kSp54OverrideMaterialsOffset, sizeof(arrData), &cache) ||
        !SafeCopyBytes(&arrNum, comp + kSp54OverrideMaterialsOffset + 8, sizeof(arrNum), &cache) ||
        !SafeCopyBytes(&arrMax, comp + kSp54OverrideMaterialsOffset + 12, sizeof(arrMax), &cache)) {
      return;
    }
    if (arrNum <= 0 || arrNum > arrMax || arrMax > 1024 || arrData < 0x10000 || (arrData & 7) != 0) return;
    if (!IsRangeReadable(arrData, static_cast<size_t>(arrNum) * sizeof(uintptr_t), &cache)) return;
    for (int32_t k = 0; k < arrNum; ++k) {
      uintptr_t elem = 0;
      if (!SafeCopyBytes(&elem, arrData + static_cast<size_t>(k) * sizeof(uintptr_t), sizeof(elem), &cache)) {
        return;
      }
      if (elem == 0) continue;
      uintptr_t elemCls = 0;
      if (!SafeCopyBytes(&elemCls, elem + 0x10, sizeof(elemCls), &cache) ||
          (getClassFlags(elemCls) & kClsMatInterface) == 0) {
        return;
      }
    }
    if (!IsRangeWritable(comp + kSp54OverrideMaterialsOffset + 8, sizeof(int32_t))) return;

    int32_t beforeNum = arrNum;
    if (g_liveEngine.ufnCleanUpOverrideMaterials != 0 && pe) {
      uint32_t cuSeh = 0;
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnCleanUpOverrideMaterials), nullptr, &cuSeh);
    }
    int32_t afterNum = 0;
    if (SafeCopyBytes(&afterNum, comp + kSp54OverrideMaterialsOffset + 8, sizeof(afterNum), &cache) &&
        afterNum > 0 && g_liveEngine.verifiedSp54Profile &&
        IsRangeWritable(comp + kSp54OverrideMaterialsOffset + 8, sizeof(int32_t))) {
      int32_t zero = 0;
      std::memcpy(reinterpret_cast<void*>(comp + kSp54OverrideMaterialsOffset + 8), &zero, sizeof(zero));
      clearedOverrides += afterNum;
    } else if (afterNum < beforeNum) {
      clearedOverrides += (beforeNum - afterNum);
    }
  };

  auto hasOldOverrideMaterial = [&](uintptr_t comp) -> bool {
    if (!g_liveEngine.verifiedSp54Profile && g_liveEngine.ufnCleanUpOverrideMaterials == 0) return false;
    uintptr_t arrData = 0;
    int32_t arrNum = 0, arrMax = 0;
    if (!SafeCopyBytes(&arrData, comp + kSp54OverrideMaterialsOffset, sizeof(arrData), &cache) ||
        !SafeCopyBytes(&arrNum, comp + kSp54OverrideMaterialsOffset + 8, sizeof(arrNum), &cache) ||
        !SafeCopyBytes(&arrMax, comp + kSp54OverrideMaterialsOffset + 12, sizeof(arrMax), &cache)) {
      return false;
    }
    if (arrNum <= 0 || arrNum > arrMax || arrMax > 1024 || arrData < 0x10000 || (arrData & 7) != 0) return false;
    for (int32_t k = 0; k < arrNum; ++k) {
      uintptr_t m = 0;
      if (SafeCopyBytes(&m, arrData + static_cast<size_t>(k) * sizeof(uintptr_t), sizeof(m), &cache) &&
          m >= 0x10000 && MaterialUsesDiscardedAsset(m, &oldRenderObjs, nullptr, &cache)) {
        return true;
      }
    }
    return false;
  };

  int failedMeshUpdates = 0;
  auto setAndVerifyMesh = [&](uintptr_t comp, FnProcessEvent pe, uintptr_t mesh) {
    auto* component = reinterpret_cast<void*>(comp);
    auto* target = reinterpret_cast<void*>(mesh);
    uint32_t seh = 0;
    if (auto direct = GetSetSkinnedAssetVtblFn(comp, &cache)) {
      SafeCallSetSkinnedAssetVtblSeh(direct, component, target, false, &seh);
    } else {
      SetSkinnedAssetParms args{target, false, {}};
      SafeCallProcessEventSeh(pe, component,
          reinterpret_cast<void*>(g_liveEngine.ufnSetSkinnedAssetAndUpdate), &args, &seh);
    }
    GetSkinnedAssetParms current{};
    if (seh == 0) {
      SafeCallProcessEventSeh(pe, component,
          reinterpret_cast<void*>(g_liveEngine.ufnGetSkinnedAsset), &current, &seh);
      if (seh == 0 && current.returnValue == target) return true;
    }
    ++failedMeshUpdates;
    return false;
  };

  // Rebind live components to newly loaded meshes & materials
  std::map<uintptr_t, uintptr_t> swappedCompToNewMesh;
  for (const auto& snap : compSnaps) {
    FnProcessEvent pe = GetObjectProcessEventFn(snap.comp, &cache);
    if (!pe) continue;

    uintptr_t swappedMesh = 0;
    if (snap.swapMesh) {
      auto bit = newExportsByPkg.find(snap.meshOrigPkgPathLower);
      uintptr_t newMesh = 0;
      if (bit != newExportsByPkg.end()) {
        auto nit = bit->second.meshesByName.find(snap.meshOrigObjNameLower);
        newMesh = (nit != bit->second.meshesByName.end()) ? nit->second : bit->second.firstMesh;
      }
      if (newMesh != 0) {
        clearComponentOverrideMaterials(snap.comp, pe);
        if (setAndVerifyMesh(snap.comp, pe, newMesh)) {
          swappedMesh = newMesh;
          swappedCompToNewMesh[snap.comp] = newMesh;
          g_hiddenModOnlyComps.erase(snap.comp);
          ++result.swappedComponents;
        }
      } else if (!snap.isHiddenRestore && reloadedPkgByPath.count(snap.meshOrigPkgPathLower) == 0) {
        uintptr_t fallbackMesh = 0;
        auto vit = g_compVanillaMesh.find(snap.comp);
        if (vit != g_compVanillaMesh.end() && !vit->second.pkgPathLower.empty()) {
          auto vbit = newExportsByPkg.find(vit->second.pkgPathLower);
          if (vbit != newExportsByPkg.end()) {
            auto vnit = vbit->second.meshesByName.find(vit->second.objNameLower);
            fallbackMesh = (vnit != vbit->second.meshesByName.end()) ? vnit->second : vbit->second.firstMesh;
          }
          if (fallbackMesh == 0) {
            void* vPkg = nullptr;
            uint32_t vSeh = 0;
            SafeCallLoadPackageSeh(g_liveEngine.fnLoadPackage, vit->second.pkgPathLower.c_str(), &vPkg, &vSeh);
            if (vSeh == 0 && vPkg != nullptr) {
              uintptr_t vPkgAddr = reinterpret_cast<uintptr_t>(vPkg);
              for (const auto& mp : meshObjs) {
                if (mp.second == vPkgAddr) {
                  fallbackMesh = mp.first;
                  break;
                }
              }
            }
          }
          if (fallbackMesh == 0) {
            for (const auto& mp : meshObjs) {
              auto pit = pkgByPtr.find(mp.second);
              if (pit != pkgByPtr.end() &&
                  ToLowerWide(pit->second.origPathWide) == vit->second.pkgPathLower) {
                fallbackMesh = mp.first;
                break;
              }
            }
          }
        }

        if (fallbackMesh != 0) {
          clearComponentOverrideMaterials(snap.comp, pe);
          if (setAndVerifyMesh(snap.comp, pe, fallbackMesh)) {
            swappedMesh = fallbackMesh;
            swappedCompToNewMesh[snap.comp] = fallbackMesh;
            g_hiddenModOnlyComps.erase(snap.comp);
            ++result.swappedComponents;
          }
        } else {
          bool isPrimary = IsPrimaryCharacterMeshComp(snap.comp, &cache);
          bool isModOnly = IsModOnlyAssetPath(snap.meshOrigPkgPathLower);
          bool hasVanillaMemo = (vit != g_compVanillaMesh.end());
          if (isModOnly && !isPrimary && !hasVanillaMemo) {
            clearComponentOverrideMaterials(snap.comp, pe);
            if (setAndVerifyMesh(snap.comp, pe, 0)) {
              g_hiddenModOnlyComps[snap.comp] = snap.meshOrigPkgPathLower;
              ++result.swappedComponents;
            }
          } else {
            LogLine("[LiveRefresh] Kept existing mesh on comp (fallback unavailable)");
          }
        }
      }
    } else if (!snap.matSlots.empty() && hasOldOverrideMaterial(snap.comp)) {
      clearComponentOverrideMaterials(snap.comp, pe);
    }

    GetNumMaterialsParms nm{};
    uint32_t seh = 0;
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(snap.comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnGetNumMaterials), &nm, &seh);
    int32_t newNumMats = (seh == 0) ? std::max<int32_t>(0, std::min<int32_t>(nm.returnValue, 128)) : 0;
    for (int32_t s = 0; s < newNumMats; ++s) {
      GetMaterialParms mp{s, 0, nullptr};
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(snap.comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnGetMaterial), &mp, &seh);
      if (seh != 0 || mp.returnValue == nullptr) continue;
      uintptr_t nowMat = reinterpret_cast<uintptr_t>(mp.returnValue);
      uintptr_t matchedOld = 0;
      if (!MaterialUsesDiscardedAsset(nowMat, &oldRenderObjs, &matchedOld, &cache)) continue;

      uintptr_t newMat = 0;
      if (swappedMesh != 0) {
        newMat = GetSkeletalMeshSlotMaterial(swappedMesh, s, &cache);
      }
      if (newMat == 0 && matchedOld != 0) {
        newMat = findReloadedMatForOld(matchedOld);
      }
      if (newMat == 0) {
        for (const auto& ms : snap.matSlots) {
          if (ms.slot == s && !ms.origPkgPathLower.empty()) {
            auto bit = newExportsByPkg.find(ms.origPkgPathLower);
            if (bit != newExportsByPkg.end()) {
              auto nit = bit->second.matsByName.find(ms.origObjNameLower);
              newMat = (nit != bit->second.matsByName.end()) ? nit->second : bit->second.firstMat;
            }
            break;
          }
        }
      }

      SetMaterialParms sm{s, 0, reinterpret_cast<void*>(newMat)};
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(snap.comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnSetMaterial), &sm, &seh);
      if (seh == 0) {
        ++result.updatedMaterials;
      }
    }
  }

  // Synchronize BOTH Silver Palace SPMIEffectManager caches (+0x5F8 per-component and +0x258 flat)
  if (!spmiManagers.empty() && g_liveEngine.verifiedSp54Profile) {
    for (uintptr_t mgr : spmiManagers) {
      // 1. Per-component saved original materials at mgr + 0x5F8 (stride 0x18)
      uintptr_t mgrData = 0;
      int32_t mgrNum = 0, mgrMax = 0;
      if (SafeCopyBytes(&mgrData, mgr + kSp54SpmiCompEntriesOffset, sizeof(mgrData), &cache) &&
          SafeCopyBytes(&mgrNum, mgr + kSp54SpmiCompEntriesOffset + 8, sizeof(mgrNum), &cache) &&
          SafeCopyBytes(&mgrMax, mgr + kSp54SpmiCompEntriesOffset + 12, sizeof(mgrMax), &cache) &&
          mgrNum > 0 && mgrNum <= mgrMax && mgrMax <= 64 && mgrData >= 0x10000 && (mgrData & 7) == 0 &&
          IsRangeReadable(mgrData, static_cast<size_t>(mgrNum) * kSp54SpmiEffectEntryStride, &cache)) {
        for (int32_t e = 0; e < mgrNum; ++e) {
          uintptr_t entryAddr = mgrData + static_cast<size_t>(e) * kSp54SpmiEffectEntryStride;
          uintptr_t entryComp = 0, matsData = 0;
          int32_t matsNum = 0, matsMax = 0;
          if (!SafeCopyBytes(&entryComp, entryAddr, sizeof(entryComp), &cache) ||
              !SafeCopyBytes(&matsData, entryAddr + 0x08, sizeof(matsData), &cache) ||
              !SafeCopyBytes(&matsNum, entryAddr + 0x10, sizeof(matsNum), &cache) ||
              !SafeCopyBytes(&matsMax, entryAddr + 0x14, sizeof(matsMax), &cache)) {
            continue;
          }
          if (entryComp < 0x10000 || matsNum <= 0 || matsNum > matsMax || matsMax > 128 ||
              matsData < 0x10000 || (matsData & 7) != 0) {
            continue;
          }
          if (!IsRangeWritable(matsData, static_cast<size_t>(matsNum) * sizeof(uintptr_t))) continue;

          auto swapIt = swappedCompToNewMesh.find(entryComp);
          bool compSwapped = (swapIt != swappedCompToNewMesh.end());
          uintptr_t swappedMesh = compSwapped ? swapIt->second : 0;
          bool hasOldSavedMat = false;
          if (!compSwapped) {
            for (int32_t s = 0; s < matsNum; ++s) {
              uintptr_t curSaved = 0;
              if (SafeCopyBytes(&curSaved, matsData + static_cast<size_t>(s) * sizeof(uintptr_t), sizeof(curSaved), &cache) &&
                  curSaved >= 0x10000 && MaterialUsesDiscardedAsset(curSaved, &oldRenderObjs, nullptr, &cache)) {
                hasOldSavedMat = true;
                break;
              }
            }
            if (!hasOldSavedMat) continue;
          }

          FnProcessEvent pe = GetObjectProcessEventFn(entryComp, &cache);
          if (!pe) continue;
          GetNumMaterialsParms nm{};
          uint32_t seh = 0;
          SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(entryComp),
                                  reinterpret_cast<void*>(g_liveEngine.ufnGetNumMaterials), &nm, &seh);
          int32_t newNumMats = (seh == 0) ? std::max<int32_t>(0, std::min<int32_t>(nm.returnValue, 128)) : 0;
          if (compSwapped && newNumMats > 0 && newNumMats < matsNum &&
              IsRangeWritable(entryAddr + 0x10, sizeof(int32_t))) {
            std::memcpy(reinterpret_cast<void*>(entryAddr + 0x10), &newNumMats, sizeof(newNumMats));
            matsNum = newNumMats;
          }

          for (int32_t s = 0; s < matsNum; ++s) {
            uintptr_t curSaved = 0;
            if (!SafeCopyBytes(&curSaved, matsData + static_cast<size_t>(s) * sizeof(uintptr_t), sizeof(curSaved), &cache)) {
              continue;
            }
            if (!compSwapped && (curSaved < 0x10000 || !MaterialUsesDiscardedAsset(curSaved, &oldRenderObjs, nullptr, &cache))) {
              continue;
            }
            uintptr_t freshMat = (swappedMesh != 0) ? GetSkeletalMeshSlotMaterial(swappedMesh, s, &cache) : 0;
            if (freshMat == 0 && s < newNumMats) {
              GetMaterialParms mp{s, 0, nullptr};
              SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(entryComp),
                                      reinterpret_cast<void*>(g_liveEngine.ufnGetMaterial), &mp, &seh);
              if (seh == 0) {
                freshMat = reinterpret_cast<uintptr_t>(mp.returnValue);
              }
            }
            if (freshMat != 0 && !MaterialUsesDiscardedAsset(freshMat, &oldRenderObjs, nullptr, &cache)) {
              std::memcpy(reinterpret_cast<void*>(matsData + static_cast<size_t>(s) * sizeof(uintptr_t)),
                          &freshMat, sizeof(freshMat));
              ++updatedSpmiMats;
            }
          }
        }
      }

      // 2. Flat material cache at mgr + 0x258 (TArray<UMaterialInterface*>)
      uintptr_t flatData = 0;
      int32_t flatNum = 0, flatMax = 0;
      if (SafeCopyBytes(&flatData, mgr + kSp54SpmiFlatMatsOffset, sizeof(flatData), &cache) &&
          SafeCopyBytes(&flatNum, mgr + kSp54SpmiFlatMatsOffset + 8, sizeof(flatNum), &cache) &&
          SafeCopyBytes(&flatMax, mgr + kSp54SpmiFlatMatsOffset + 12, sizeof(flatMax), &cache) &&
          flatNum > 0 && flatNum <= flatMax && flatMax <= 256 && flatData >= 0x10000 && (flatData & 7) == 0 &&
          IsRangeWritable(flatData, static_cast<size_t>(flatNum) * sizeof(uintptr_t))) {
        for (int32_t k = 0; k < flatNum; ++k) {
          uintptr_t curMat = 0;
          uintptr_t slotAddr = flatData + static_cast<size_t>(k) * sizeof(uintptr_t);
          if (!SafeCopyBytes(&curMat, slotAddr, sizeof(curMat), &cache) || curMat < 0x10000) continue;
          uintptr_t matchedOld = 0;
          if (!MaterialUsesDiscardedAsset(curMat, &oldRenderObjs, &matchedOld, &cache)) continue;
          uintptr_t newMat = findReloadedMatForOld(matchedOld != 0 ? matchedOld : curMat);
          if (newMat != 0 && !MaterialUsesDiscardedAsset(newMat, &oldRenderObjs, nullptr, &cache)) {
            std::memcpy(reinterpret_cast<void*>(slotAddr), &newMat, sizeof(newMat));
            ++updatedSpmiMats;
          }
        }
      }
    }
  }

  // Arm 2-shot post-swap WM_TIMER (140 ms x 2) to repair any late-rebound /Temp/ materials
  if (!swappedCompToNewMesh.empty() && g_gameHwnd && IsWindow(g_gameHwnd)) {
    g_lateCheckComps = swappedCompToNewMesh;
    g_lateCheckTicksLeft = 2;
    SetTimer(g_gameHwnd, kSilveriumLateCheckTimerId, 140, nullptr);
  }

  QueryPerformanceCounter(&qpcEnd);
  result.ok = true;
  std::ostringstream log;
  log << "[LiveRefresh] seedIds=" << targetPkgIds.size()
      << " renamed=" << result.renamedPackages
      << " reloaded=" << result.reloadedPackages
      << " meshChecksFailed=" << failedMeshUpdates
      << " swappedComps=" << result.swappedComponents
      << " updatedMats=" << result.updatedMaterials
      << " clearedOverrides=" << clearedOverrides
      << " spmiMats=" << updatedSpmiMats
      << " totalMs=" << static_cast<int>(msBetween(qpcStart, qpcEnd) + 0.5)
      << " (init=" << static_cast<int>(msBetween(qpcStart, qpcInitDone) + 0.5)
      << " walk=" << static_cast<int>(msBetween(qpcInitDone, qpcWalkDone) + 0.5)
      << " reload=" << static_cast<int>(msBetween(qpcWalkDone, qpcReloadDone) + 0.5)
      << " swap=" << static_cast<int>(msBetween(qpcReloadDone, qpcEnd) + 0.5) << ")";
  LogLine(log.str());
  return result;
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

std::string FormatPieceLabel(const std::string& rawMatName) {
  std::string s = rawMatName;
  auto stripPrefix = [&](const char* pfx) {
    size_t len = std::strlen(pfx);
    if (s.size() > len && _strnicmp(s.c_str(), pfx, len) == 0) {
      s = s.substr(len);
    }
  };
  stripPrefix("MID_");
  stripPrefix("MIC_");
  stripPrefix("Mat_");
  stripPrefix("MI_");
  stripPrefix("M_");

  auto stripSuffix = [&](const char* sfx) {
    size_t len = std::strlen(sfx);
    if (s.size() > len && _strnicmp(s.c_str() + (s.size() - len), sfx, len) == 0) {
      s = s.substr(0, s.size() - len);
    }
  };
  stripSuffix("_Inst");
  stripSuffix("_C");

  std::replace(s.begin(), s.end(), '_', ' ');
  std::vector<std::string> tokens;
  std::istringstream iss(s);
  std::string tok;
  while (iss >> tok) tokens.push_back(tok);
  if (tokens.empty()) return rawMatName;

  // Drop trailing UE dynamic material instance ID tokens (6+ digits, e.g. 2147364820)
  while (tokens.size() > 1 && tokens.back().size() >= 6 &&
         std::all_of(tokens.back().begin(), tokens.back().end(),
                     [](unsigned char ch) { return ch >= '0' && ch <= '9'; })) {
    tokens.pop_back();
  }

  auto isLeadingNoise = [](const std::string& t) -> bool {
    std::string low = t;
    for (char& c : low) {
      if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + ('a' - 'A'));
    }
    if (low == "c" || low == "default" || low == "lod") return true;
    if (low.size() > 7 && low.compare(low.size() - 7, 7, "default") == 0) return true;
    static const char* kChars[] = {
        "alf", "faessy", "feys", "fey", "ashley", "cinderella", "munin", "hugin",
        "gratia", "tinsley", "firtho", "susan", "cynthia", "redrose", "rosy",
        "cordelia", "argos", "bentham", "kaboom", "skink", "gucia", "guna",
        "bunsen", "rex", "rexhero", "lorin", "grimm", "morgane",
    };
    for (const char* name : kChars) {
      if (low == name) return true;
    }
    return false;
  };

  while (tokens.size() > 1 && isLeadingNoise(tokens.front())) {
    tokens.erase(tokens.begin());
  }

  std::string out;
  for (size_t i = 0; i < tokens.size(); ++i) {
    if (i > 0) out += ' ';
    out += tokens[i];
  }
  return out.empty() ? rawMatName : out;
}

std::string PtrToHexId(uintptr_t ptr) {
  std::ostringstream oss;
  oss << "0x" << std::hex << ptr;
  return oss.str();
}

uintptr_t HexIdToPtr(const std::string& s) {
  if (s.empty()) return 0;
  try {
    return static_cast<uintptr_t>(std::stoull(s, nullptr, 0));
  } catch (...) {
    return 0;
  }
}

void CollectLiveCharacterSkinnedComps(
    std::vector<uintptr_t>& outComps,
    ProbeRegionCache* cache) {
  outComps.clear();
  if (!g_liveEngine.ready || !g_liveEngine.objObjectsAddr) return;
  uintptr_t chunksPtr = 0;
  int32_t numElements = 0;
  if (!SafeCopyBytes(&chunksPtr, g_liveEngine.objObjectsAddr, sizeof(chunksPtr), cache) ||
      !SafeCopyBytes(&numElements, g_liveEngine.objObjectsAddr + 0x14, sizeof(numElements), cache) ||
      chunksPtr < 0x10000 || numElements <= 0 || numElements > 2000000) {
    return;
  }

  std::string objName;
  std::string outerName;
  const int32_t numChunks = (numElements + 65535) / 65536;
  for (int32_t c = 0; c < numChunks; ++c) {
    uintptr_t chunkPtr = 0;
    if (!SafeCopyBytes(&chunkPtr, chunksPtr + static_cast<size_t>(c) * sizeof(uintptr_t), sizeof(chunkPtr), cache) ||
        chunkPtr < 0x10000) {
      continue;
    }
    const int32_t count = std::min<int32_t>(65536, numElements - c * 65536);
    for (int32_t i = 0; i < count; ++i) {
      uintptr_t obj = 0;
      if (!SafeCopyBytes(&obj, chunkPtr + static_cast<size_t>(i) * g_liveEngine.itemStride, sizeof(obj), cache) ||
          obj < 0x10000) {
        continue;
      }
      if (!IsObjectA(obj, g_liveEngine.clsSkinnedMeshComponent, cache)) continue;

      uintptr_t outer = 0;
      SafeCopyBytes(&outer, obj + 0x20, sizeof(outer), cache);
      if (outer < 0x10000) continue;

      if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, obj, objName, cache)) continue;
      if (objName.rfind("Default__", 0) == 0) continue;
      if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, outer, outerName, cache)) continue;
      if (outerName.empty() || outerName.rfind("Default__", 0) == 0 ||
          outerName.rfind("/Script/", 0) == 0) {
        continue;
      }
      outComps.push_back(obj);
    }
  }
}

static std::string ToLowerAsciiCopy(const std::string& s) {
  std::string out = s;
  for (char& c : out) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + ('a' - 'A'));
  }
  return out;
}

static bool IsNonOutfitMeshName(const std::string& lowerName) {
  static const char* kExcludeTokens[] = {
      "weapon", "wpn", "sword", "gun", "pistol", "rifle", "blade", "staff",
      "spear", "shield", "bow", "horse", "mount", "pegasus", "carriage",
      "shadow", "proxy", "collision", "collider", "camera", "vfx",
      "niagara", "decal", "outline",
  };
  for (const char* tok : kExcludeTokens) {
    if (lowerName.find(tok) != std::string::npos) return true;
  }
  return false;
}

static bool IsPlayableCharacterHint(const std::string& lowerText) {
  static const char* kHints[] = {
      "alf", "cinderella", "ashley", "redrose", "red_rose", "rosy", "cordelia",
      "gratia", "argos", "bentham", "firtho", "kaboom", "skink", "cynthia",
      "tinsley", "gucia", "guna", "munin", "hugin", "faessy", "feys", "fey",
      "susan", "bunsen", "rex", "rexhero", "lorin", "grimm", "morgane",
      "bp_char", "player", "hero", "playable",
  };
  for (const char* h : kHints) {
    if (lowerText.find(h) != std::string::npos) return true;
  }
  return false;
}

static bool GetSkeletalMeshSlotName(
    uintptr_t meshObj,
    int32_t slot,
    std::string& outName,
    ProbeRegionCache* cache) {
  outName.clear();
  if (!g_liveEngine.verifiedSp54Profile || meshObj < 0x10000 || slot < 0) return false;
  uintptr_t arrData = 0;
  int32_t arrNum = 0, arrMax = 0;
  if (!SafeCopyBytes(&arrData, meshObj + kSp54SkeletalMeshMaterialsOffset, sizeof(arrData), cache) ||
      !SafeCopyBytes(&arrNum, meshObj + kSp54SkeletalMeshMaterialsOffset + 8, sizeof(arrNum), cache) ||
      !SafeCopyBytes(&arrMax, meshObj + kSp54SkeletalMeshMaterialsOffset + 12, sizeof(arrMax), cache)) {
    return false;
  }
  if (arrNum <= 0 || slot >= arrNum || arrNum > arrMax || arrMax > 256 ||
      arrData < 0x10000 || (arrData & 7) != 0) {
    return false;
  }
  uint32_t compIdx = 0;
  if (!SafeCopyBytes(&compIdx, arrData + static_cast<size_t>(slot) * kSp54SkeletalMaterialStride + 0x08,
                     sizeof(compIdx), cache)) {
    return false;
  }
  char slotBuf[128]{};
  if (!ResolveFNameFromPool(g_liveEngine.fnamePoolAddr, compIdx, slotBuf, sizeof(slotBuf), cache)) {
    return false;
  }
  if (!slotBuf[0] || _stricmp(slotBuf, "None") == 0) return false;
  outName = slotBuf;
  return true;
}

void ReapplyHiddenOverridesForComp(uintptr_t comp) {
  FnProcessEvent callFn = g_origProcessEvent;
  if (!callFn || comp < 0x10000) return;

  bool hideWhole = false;
  std::vector<int32_t> slots;
  {
    std::unique_lock<std::mutex> lk(g_pieceOverrideMutex, std::try_to_lock);
    if (!lk.owns_lock()) return;
    hideWhole = g_hiddenPieceComps.count(comp) > 0;
    auto it = g_hiddenPieceSlots.find(comp);
    if (it != g_hiddenPieceSlots.end()) {
      slots.assign(it->second.begin(), it->second.end());
    }
  }
  if (!hideWhole && slots.empty()) return;

  if (hideWhole && g_liveEngine.ufnSetVisibility) {
    struct SetVisibilityParms {
      uint8_t bNewVisibility = 0;
      uint8_t bPropagateToChildren = 0;
    } vp{0, 0};
    uint32_t seh = 0;
    SafeCallProcessEventSeh(callFn, reinterpret_cast<void*>(comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnSetVisibility), &vp, &seh);
  }

  if (!slots.empty() && g_liveEngine.ufnShowMaterialSection) {
    struct ShowMaterialSectionParms {
      int32_t materialId = 0;
      int32_t sectionIndex = 0;
      uint8_t bShow = 0;
      uint8_t pad[3]{};
      int32_t lodIndex = 0;
    };
    for (int32_t slot : slots) {
      for (int32_t lod = 0; lod < 4; ++lod) {
        ShowMaterialSectionParms spAll{slot, -1, 0, {0, 0, 0}, lod};
        uint32_t seh = 0;
        SafeCallProcessEventSeh(callFn, reinterpret_cast<void*>(comp),
                                reinterpret_cast<void*>(g_liveEngine.ufnShowMaterialSection),
                                &spAll, &seh);
        ShowMaterialSectionParms spExact{slot, slot, 0, {0, 0, 0}, lod};
        seh = 0;
        SafeCallProcessEventSeh(callFn, reinterpret_cast<void*>(comp),
                                reinterpret_cast<void*>(g_liveEngine.ufnShowMaterialSection),
                                &spExact, &seh);
      }
    }
  }
}

static void RefreshWatchedAnimInstancesLocked(ProbeRegionCache* cache) {
  std::set<uintptr_t> activeComps;
  for (const auto& kv : g_hiddenPieceSlots) activeComps.insert(kv.first);
  for (uintptr_t c : g_hiddenPieceComps) activeComps.insert(c);

  uintptr_t nextInsts[kMaxWatchedAnimInsts]{};
  uintptr_t nextComps[kMaxWatchedAnimInsts]{};
  size_t writeIdx = 0;

  auto addWatch = [&](uintptr_t watched, uintptr_t comp) {
    if (watched < 0x10000 || writeIdx >= kMaxWatchedAnimInsts) return;
    for (size_t k = 0; k < writeIdx; ++k) {
      if (nextInsts[k] == watched && nextComps[k] == comp) return;
    }
    nextInsts[writeIdx] = watched;
    nextComps[writeIdx] = comp;
    ++writeIdx;
  };

  auto CallReturnPtrFnLocal = [&](uintptr_t obj, uintptr_t ufn) -> uintptr_t {
    if (!obj || !ufn) return 0;
    FnProcessEvent pe = g_origProcessEvent ? g_origProcessEvent : GetObjectProcessEventFn(obj, cache);
    if (!pe) return 0;
    struct ReturnPtrParms { void* returnValue = nullptr; } parms{};
    uint32_t seh = 0;
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(obj),
                            reinterpret_cast<void*>(ufn), &parms, &seh);
    return (seh == 0) ? reinterpret_cast<uintptr_t>(parms.returnValue) : 0;
  };

  for (uintptr_t comp : activeComps) {
    if (writeIdx >= kMaxWatchedAnimInsts) break;
    uintptr_t ppInst = CallReturnPtrFnLocal(comp, g_liveEngine.ufnGetPostProcessInstance);
    uintptr_t animInst = CallReturnPtrFnLocal(comp, g_liveEngine.ufnGetAnimInstance);
    uintptr_t owner = CallReturnPtrFnLocal(comp, g_liveEngine.ufnGetOwner);
    if (owner < 0x10000) SafeCopyBytes(&owner, comp + 0x20, sizeof(owner), cache);
    addWatch(ppInst, comp);
    addWatch(animInst, comp);
    addWatch(owner, comp);
  }

  for (size_t i = 0; i < kMaxWatchedAnimInsts; ++i) {
    g_watchedAnimInsts[i].store(nextInsts[i], std::memory_order_relaxed);
    g_watchedAnimComps[i].store(nextComps[i], std::memory_order_relaxed);
  }
  g_hasActivePieceOverrides.store(!activeComps.empty(), std::memory_order_release);
}

static uintptr_t CallReturnPtrFn(uintptr_t obj, uintptr_t ufn, ProbeRegionCache* cache) {
  if (!obj || !ufn) return 0;
  FnProcessEvent pe = GetObjectProcessEventFn(obj, cache);
  if (!pe) return 0;
  struct ReturnPtrParms { void* returnValue = nullptr; } parms{};
  uint32_t seh = 0;
  SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(obj),
                          reinterpret_cast<void*>(ufn), &parms, &seh);
  return (seh == 0) ? reinterpret_cast<uintptr_t>(parms.returnValue) : 0;
}

static bool CallReturnBoolFn(uintptr_t obj, uintptr_t ufn, bool defaultVal, ProbeRegionCache* cache) {
  if (!obj || !ufn) return defaultVal;
  FnProcessEvent pe = GetObjectProcessEventFn(obj, cache);
  if (!pe) return defaultVal;
  struct ReturnBoolParms { uint8_t returnValue = 0; } parms{};
  uint32_t seh = 0;
  SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(obj),
                          reinterpret_cast<void*>(ufn), &parms, &seh);
  return (seh == 0) ? (parms.returnValue != 0) : defaultVal;
}

static bool CallWasRecentlyRendered(uintptr_t comp, float tolerance, ProbeRegionCache* cache) {
  if (!comp || !g_liveEngine.ufnWasRecentlyRendered) return true;
  FnProcessEvent pe = GetObjectProcessEventFn(comp, cache);
  if (!pe) return true;
  struct WasRecentlyRenderedParms {
    float tolerance = 0.5f;
    uint8_t returnValue = 0;
    uint8_t pad[3]{};
  } parms{};
  parms.tolerance = tolerance;
  uint32_t seh = 0;
  SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                          reinterpret_cast<void*>(g_liveEngine.ufnWasRecentlyRendered), &parms, &seh);
  return (seh == 0) ? (parms.returnValue != 0) : true;
}

static uintptr_t ResolveCompOwnerActor(uintptr_t comp, ProbeRegionCache* cache) {
  uintptr_t owner = CallReturnPtrFn(comp, g_liveEngine.ufnGetOwner, cache);
  if (owner >= 0x10000) return owner;
  uintptr_t outer = 0;
  SafeCopyBytes(&outer, comp + 0x20, sizeof(outer), cache);
  return (outer >= 0x10000) ? outer : 0;
}

static uintptr_t ResolveRootActor(uintptr_t actor, ProbeRegionCache* cache) {
  if (actor < 0x10000 || !g_liveEngine.ufnGetAttachParentActor) return actor;
  uintptr_t cur = actor;
  for (int hop = 0; hop < 3; ++hop) {
    uintptr_t parent = CallReturnPtrFn(cur, g_liveEngine.ufnGetAttachParentActor, cache);
    if (parent < 0x10000 || parent == cur) break;
    cur = parent;
  }
  return cur;
}

static uintptr_t FindLocalPlayerController(ProbeRegionCache* cache) {
  if (!g_liveEngine.clsPlayerController || !g_liveEngine.objObjectsAddr) return 0;
  uintptr_t chunksPtr = 0;
  int32_t numElements = 0;
  if (!SafeCopyBytes(&chunksPtr, g_liveEngine.objObjectsAddr, sizeof(chunksPtr), cache) ||
      !SafeCopyBytes(&numElements, g_liveEngine.objObjectsAddr + 0x14, sizeof(numElements), cache) ||
      chunksPtr < 0x10000 || numElements <= 0 || numElements > 2000000) {
    return 0;
  }
  std::string objName;
  uintptr_t fallbackPc = 0;
  const int32_t numChunks = (numElements + 65535) / 65536;
  for (int32_t c = 0; c < numChunks; ++c) {
    uintptr_t chunkPtr = 0;
    if (!SafeCopyBytes(&chunkPtr, chunksPtr + static_cast<size_t>(c) * sizeof(uintptr_t), sizeof(chunkPtr), cache) ||
        chunkPtr < 0x10000) {
      continue;
    }
    const int32_t count = std::min<int32_t>(65536, numElements - c * 65536);
    for (int32_t i = 0; i < count; ++i) {
      uintptr_t obj = 0;
      if (!SafeCopyBytes(&obj, chunkPtr + static_cast<size_t>(i) * g_liveEngine.itemStride, sizeof(obj), cache) ||
          obj < 0x10000) {
        continue;
      }
      if (!IsObjectA(obj, g_liveEngine.clsPlayerController, cache)) continue;
      if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, obj, objName, cache)) continue;
      if (objName.rfind("Default__", 0) == 0) continue;
      if (CallReturnBoolFn(obj, g_liveEngine.ufnIsLocalPlayerController, true, cache)) {
        return obj;
      }
      if (!fallbackPc) fallbackPc = obj;
    }
  }
  return fallbackPc;
}

void CollectLivePcAndSkinnedComps(
    std::vector<uintptr_t>& outComps,
    uintptr_t& outLocalPc,
    ProbeRegionCache* cache) {
  outComps.clear();
  outLocalPc = 0;
  if (!g_liveEngine.ready || !g_liveEngine.objObjectsAddr) return;
  uintptr_t chunksPtr = 0;
  int32_t numElements = 0;
  if (!SafeCopyBytes(&chunksPtr, g_liveEngine.objObjectsAddr, sizeof(chunksPtr), cache) ||
      !SafeCopyBytes(&numElements, g_liveEngine.objObjectsAddr + 0x14, sizeof(numElements), cache) ||
      chunksPtr < 0x10000 || numElements <= 0 || numElements > 2000000) {
    return;
  }

  std::string objName;
  std::string outerName;
  uintptr_t fallbackPc = 0;
  const int32_t numChunks = (numElements + 65535) / 65536;
  for (int32_t c = 0; c < numChunks; ++c) {
    uintptr_t chunkPtr = 0;
    if (!SafeCopyBytes(&chunkPtr, chunksPtr + static_cast<size_t>(c) * sizeof(uintptr_t), sizeof(chunkPtr), cache) ||
        chunkPtr < 0x10000) {
      continue;
    }
    const int32_t count = std::min<int32_t>(65536, numElements - c * 65536);
    for (int32_t i = 0; i < count; ++i) {
      uintptr_t obj = 0;
      if (!SafeCopyBytes(&obj, chunkPtr + static_cast<size_t>(i) * g_liveEngine.itemStride, sizeof(obj), cache) ||
          obj < 0x10000) {
        continue;
      }
      if (g_liveEngine.clsPlayerController && outLocalPc == 0 &&
          IsObjectA(obj, g_liveEngine.clsPlayerController, cache)) {
        if (ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, obj, objName, cache) &&
            objName.rfind("Default__", 0) != 0) {
          if (CallReturnBoolFn(obj, g_liveEngine.ufnIsLocalPlayerController, true, cache)) {
            outLocalPc = obj;
          } else if (!fallbackPc) {
            fallbackPc = obj;
          }
        }
        continue;
      }
      if (!IsObjectA(obj, g_liveEngine.clsSkinnedMeshComponent, cache)) continue;

      uintptr_t outer = 0;
      SafeCopyBytes(&outer, obj + 0x20, sizeof(outer), cache);
      if (outer < 0x10000) continue;

      if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, obj, objName, cache)) continue;
      if (objName.rfind("Default__", 0) == 0) continue;
      if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, outer, outerName, cache)) continue;
      if (outerName.empty() || outerName.rfind("Default__", 0) == 0 ||
          outerName.rfind("/Script/", 0) == 0) {
        continue;
      }
      outComps.push_back(obj);
    }
  }
  if (!outLocalPc) outLocalPc = fallbackPc;
}

void ExecuteListPiecesDirect(PakOpRequest* req) {
  if (!req) return;
  std::string initErr;
  if (!EnsureLiveRefreshEngineReady(initErr)) {
    req->ok = false;
    req->error = initErr;
    req->jsonResponse = json{
        {"ok", false},
        {"runtimeVersion", kRuntimeVersion},
        {"canToggleSections", false},
        {"canToggleMeshes", false},
        {"components", json::array()},
        {"error", initErr},
    }.dump();
    return;
  }

  ProbeRegionCache cache{};
  std::vector<uintptr_t> comps;
  uintptr_t localPc = 0;
  CollectLivePcAndSkinnedComps(comps, localPc, &cache);
  g_cachedLocalPc = localPc;

  std::set<uintptr_t> liveSet(comps.begin(), comps.end());
  {
    std::lock_guard<std::mutex> pLock(g_pieceOverrideMutex);
    bool changed = false;
    for (auto it = g_hiddenPieceSlots.begin(); it != g_hiddenPieceSlots.end();) {
      if (liveSet.count(it->first) == 0) {
        it = g_hiddenPieceSlots.erase(it);
        changed = true;
      } else {
        ++it;
      }
    }
    for (auto it = g_hiddenPieceComps.begin(); it != g_hiddenPieceComps.end();) {
      if (liveSet.count(*it) == 0) {
        it = g_hiddenPieceComps.erase(it);
        changed = true;
      } else {
        ++it;
      }
    }
    if (changed) RefreshWatchedAnimInstancesLocked(&cache);
  }

  struct GetSkinnedAssetParms { void* returnValue = nullptr; };
  struct GetNumMaterialsParms { int32_t returnValue = 0; };
  struct GetMaterialParms { int32_t elementIndex = 0; uint32_t pad = 0; void* returnValue = nullptr; };

  struct CompInfo {
    uintptr_t comp = 0;
    uintptr_t meshPtr = 0;
    uintptr_t ownerActor = 0;
    uintptr_t rootActor = 0;
    std::string compName;
    std::string meshName;
    std::string actorName;
    int32_t numMats = 0;
    bool isUserHidden = false;
    bool isVisible = true;
    bool recentlyRendered = true;
    bool isPrimary = false;
  };

  std::vector<CompInfo> allInfos;
  allInfos.reserve(comps.size());

  for (uintptr_t comp : comps) {
    FnProcessEvent pe = GetObjectProcessEventFn(comp, &cache);
    if (!pe) continue;

    std::string compName;
    if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, comp, compName, &cache)) continue;
    const std::string compNameLower = ToLowerAsciiCopy(compName);
    if (IsNonOutfitMeshName(compNameLower)) continue;

    uint32_t seh = 0;
    GetSkinnedAssetParms gm{};
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnGetSkinnedAsset), &gm, &seh);
    if (seh != 0 || !gm.returnValue) continue;
    uintptr_t meshPtr = reinterpret_cast<uintptr_t>(gm.returnValue);
    std::string meshName;
    if (!ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, meshPtr, meshName, &cache)) continue;
    const std::string meshNameLower = ToLowerAsciiCopy(meshName);
    if (IsNonOutfitMeshName(meshNameLower)) continue;

    GetNumMaterialsParms nm{};
    seh = 0;
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                            reinterpret_cast<void*>(g_liveEngine.ufnGetNumMaterials), &nm, &seh);
    if (seh != 0 || nm.returnValue <= 0 || nm.returnValue > 64) continue;

    uintptr_t ownerActor = ResolveCompOwnerActor(comp, &cache);
    uintptr_t rootActor = ResolveRootActor(ownerActor, &cache);
    std::string actorName = "UnknownActor";
    if (rootActor >= 0x10000) {
      ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, rootActor, actorName, &cache);
    }

    const bool isUserHidden = g_hiddenPieceComps.count(comp) > 0;
    const bool compVisible = CallReturnBoolFn(comp, g_liveEngine.ufnIsVisible, true, &cache);
    const bool ownerHidden = CallReturnBoolFn(ownerActor, g_liveEngine.ufnActorIsHidden, false, &cache);
    const bool rootHidden =
        (rootActor != ownerActor)
            ? CallReturnBoolFn(rootActor, g_liveEngine.ufnActorIsHidden, false, &cache)
            : ownerHidden;
    const bool isVisible = compVisible && !ownerHidden && !rootHidden;
    const bool recentlyRendered = isUserHidden || CallWasRecentlyRendered(comp, 0.5f, &cache);
    const bool isPrimary = IsPrimaryCharacterMeshComp(comp, &cache);

    allInfos.push_back({
        comp, meshPtr, ownerActor, rootActor, std::move(compName), std::move(meshName),
        std::move(actorName), nm.returnValue, isUserHidden, isVisible, recentlyRendered, isPrimary,
    });
  }

  uintptr_t rawPawn = CallReturnPtrFn(localPc, g_liveEngine.ufnK2GetPawn, &cache);
  uintptr_t rawView = CallReturnPtrFn(localPc, g_liveEngine.ufnGetViewTarget, &cache);
  uintptr_t pawnRoot = ResolveRootActor(rawPawn, &cache);
  uintptr_t viewRoot = ResolveRootActor(rawView, &cache);

  auto countForRoot = [&](uintptr_t root, bool requireRecent) -> int {
    if (root < 0x10000) return 0;
    int cnt = 0;
    for (const auto& info : allInfos) {
      if (info.rootActor != root) continue;
      if (info.isUserHidden || (info.isVisible && (!requireRecent || info.recentlyRendered))) {
        ++cnt;
      }
    }
    return cnt;
  };

  uintptr_t targetActor = 0;
  std::string detectionSource = "none";

  const int viewRecent = (viewRoot >= 0x10000 && viewRoot != pawnRoot) ? countForRoot(viewRoot, true) : 0;
  const int pawnRecent = countForRoot(pawnRoot, true);
  const int pawnAny = countForRoot(pawnRoot, false);

  if (viewRecent > 0 && pawnRecent == 0) {
    targetActor = viewRoot;
    detectionSource = "view_target";
  } else if (pawnRecent > 0) {
    targetActor = pawnRoot;
    detectionSource = "player_pawn";
  } else if (pawnAny > 0) {
    targetActor = pawnRoot;
    detectionSource = "player_pawn";
  } else {
    // Wardrobe / preview screen: pick single highest-scoring visible & recently rendered character actor
    struct RootScore {
      int score = 0;
      int count = 0;
      bool hasRecent = false;
    };
    std::map<uintptr_t, RootScore> scores;
    for (const auto& info : allInfos) {
      if (info.rootActor < 0x10000) continue;
      if (!info.isUserHidden && !info.isVisible) continue;
      if (!info.isUserHidden && !info.recentlyRendered) continue;
      auto& sc = scores[info.rootActor];
      ++sc.count;
      sc.hasRecent = sc.hasRecent || info.recentlyRendered;
      if (info.isPrimary) sc.score += 50;
      if (IsPlayableCharacterHint(ToLowerAsciiCopy(info.actorName))) sc.score += 40;
      if (IsPlayableCharacterHint(ToLowerAsciiCopy(info.meshName))) sc.score += 30;
      sc.score += std::min(info.numMats, 16);
    }
    int bestScore = -1;
    for (const auto& kv : scores) {
      if (kv.second.score > bestScore) {
        bestScore = kv.second.score;
        targetActor = kv.first;
        detectionSource = "preview_character";
      }
    }
  }

  std::string activeActorName;
  if (targetActor >= 0x10000) {
    ResolveObjectNameWithNumber(g_liveEngine.fnamePoolAddr, targetActor, activeActorName, &cache);
  }

  int targetMeshCount = 0;
  for (const auto& info : allInfos) {
    if (info.rootActor == targetActor && (info.isVisible || info.isUserHidden)) {
      ++targetMeshCount;
    }
  }
  const bool multiMemberWrapper = targetMeshCount > 1;

  json componentsArr = json::array();
  std::string matName;
  g_lastScannedComps.clear();

  for (const auto& info : allInfos) {
    if (targetActor == 0 || info.rootActor != targetActor) continue;
    if (!info.isVisible && !info.isUserHidden) continue;
    if (multiMemberWrapper && !info.isUserHidden && !info.recentlyRendered) continue;

    FnProcessEvent pe = GetObjectProcessEventFn(info.comp, &cache);
    if (!pe) continue;
    g_lastScannedComps.insert(info.comp);

    const auto hiddenIt = g_hiddenPieceSlots.find(info.comp);
    json piecesArr = json::array();
    for (int32_t slot = 0; slot < info.numMats; ++slot) {
      GetMaterialParms mp{};
      mp.elementIndex = slot;
      uint32_t seh = 0;
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(info.comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnGetMaterial), &mp, &seh);
      if (seh != 0 || !mp.returnValue) {
        matName = "Slot_" + std::to_string(slot);
      } else if (!ResolveObjectNameWithNumber(
                     g_liveEngine.fnamePoolAddr,
                     reinterpret_cast<uintptr_t>(mp.returnValue),
                     matName,
                     &cache)) {
        matName = "Slot_" + std::to_string(slot);
      }
      const bool visible =
          hiddenIt == g_hiddenPieceSlots.end() || hiddenIt->second.count(slot) == 0;
      std::string slotName;
      std::string displayLabel =
          GetSkeletalMeshSlotName(info.meshPtr, slot, slotName, &cache)
              ? FormatPieceLabel(slotName)
              : FormatPieceLabel(matName);
      piecesArr.push_back({
          {"slotIndex", slot},
          {"materialName", matName},
          {"label", displayLabel},
          {"visible", visible},
      });
    }

    componentsArr.push_back({
        {"compId", PtrToHexId(info.comp)},
        {"compName", info.compName},
        {"meshName", info.meshName},
        {"actorName", info.actorName},
        {"visible", !info.isUserHidden},
        {"pieces", piecesArr},
    });
  }

  req->ok = true;
  req->jsonResponse = json{
      {"ok", true},
      {"runtimeVersion", kRuntimeVersion},
      {"canToggleSections", g_liveEngine.ufnShowMaterialSection != 0},
      {"canToggleMeshes", g_liveEngine.ufnSetVisibility != 0},
      {"activeActorName", activeActorName},
      {"detectionSource", detectionSource},
      {"components", componentsArr},
  }.dump();
}

void ExecuteSetPieceDirect(PakOpRequest* req) {
  if (!req) return;
  std::string initErr;
  if (!EnsureLiveRefreshEngineReady(initErr)) {
    req->ok = false;
    req->error = initErr;
    req->jsonResponse = json{{"ok", false}, {"error", initErr}}.dump();
    return;
  }

  std::string compId;
  int32_t slotIndex = -1;
  bool visible = true;
  try {
    auto obj = json::parse(req->jsonPayload);
    compId = obj.value("compId", "");
    slotIndex = obj.value("slotIndex", -99);
    visible = obj.value("visible", true);
  } catch (const std::exception& ex) {
    req->ok = false;
    req->error = ex.what();
    req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
    return;
  }

  const uintptr_t targetComp = HexIdToPtr(compId);
  if (targetComp < 0x10000 || slotIndex < -1 || slotIndex >= 64) {
    req->ok = false;
    req->error = "Invalid component id or slot index.";
    req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
    return;
  }

  ProbeRegionCache cache{};
  bool isLiveTarget = false;
  if (g_lastScannedComps.count(targetComp) > 0) {
    isLiveTarget = IsObjectA(targetComp, g_liveEngine.clsSkinnedMeshComponent, &cache);
  } else {
    std::vector<uintptr_t> comps;
    CollectLiveCharacterSkinnedComps(comps, &cache);
    isLiveTarget = std::find(comps.begin(), comps.end(), targetComp) != comps.end();
  }
  if (!isLiveTarget) {
    g_lastScannedComps.erase(targetComp);
    req->ok = false;
    req->error = "Mesh component is no longer live. Click Scan to refresh.";
    req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
    return;
  }

  FnProcessEvent pe = GetObjectProcessEventFn(targetComp, &cache);
  if (!pe) {
    req->ok = false;
    req->error = "Could not resolve ProcessEvent on mesh component.";
    req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
    return;
  }

  if (slotIndex == -1) {
    if (!g_liveEngine.ufnSetVisibility) {
      req->ok = false;
      req->error = "SetVisibility is not available in this game build.";
      req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
      return;
    }
    struct SetVisibilityParms {
      uint8_t bNewVisibility = 1;
      uint8_t bPropagateToChildren = 0;
    } vp{};
    vp.bNewVisibility = visible ? 1 : 0;
    vp.bPropagateToChildren = 0;
    uint32_t seh = 0;
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(targetComp),
                            reinterpret_cast<void*>(g_liveEngine.ufnSetVisibility), &vp, &seh);
    if (seh != 0) {
      req->ok = false;
      req->error = "SetVisibility raised an exception.";
      req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
      return;
    }
    {
      std::lock_guard<std::mutex> pLock(g_pieceOverrideMutex);
      if (visible) g_hiddenPieceComps.erase(targetComp);
      else g_hiddenPieceComps.insert(targetComp);
      RefreshWatchedAnimInstancesLocked(&cache);
    }
    req->ok = true;
    req->jsonResponse = json{{"ok", true}, {"visible", visible}}.dump();
    return;
  }

  if (!g_liveEngine.ufnShowMaterialSection) {
    req->ok = false;
    req->error = "ShowMaterialSection is not available in this game build.";
    req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
    return;
  }

  struct GetNumMaterialsParms { int32_t returnValue = 0; };
  GetNumMaterialsParms nm{};
  uint32_t seh = 0;
  SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(targetComp),
                          reinterpret_cast<void*>(g_liveEngine.ufnGetNumMaterials), &nm, &seh);
  if (seh != 0 || slotIndex >= nm.returnValue) {
    req->ok = false;
    req->error = "Slot index out of range for this mesh.";
    req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
    return;
  }

  struct ShowMaterialSectionParms {
    int32_t materialId = 0;
    int32_t sectionIndex = 0;
    uint8_t bShow = 1;
    uint8_t pad[3]{};
    int32_t lodIndex = 0;
  };
  int appliedLods = 0;
  for (int32_t lod = 0; lod < 4; ++lod) {
    ShowMaterialSectionParms spAll{};
    spAll.materialId = slotIndex;
    spAll.sectionIndex = -1;
    spAll.bShow = visible ? 1 : 0;
    spAll.lodIndex = lod;
    seh = 0;
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(targetComp),
                            reinterpret_cast<void*>(g_liveEngine.ufnShowMaterialSection),
                            &spAll, &seh);
    if (seh == 0) ++appliedLods;

    ShowMaterialSectionParms spExact{};
    spExact.materialId = slotIndex;
    spExact.sectionIndex = slotIndex;
    spExact.bShow = visible ? 1 : 0;
    spExact.lodIndex = lod;
    seh = 0;
    SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(targetComp),
                            reinterpret_cast<void*>(g_liveEngine.ufnShowMaterialSection),
                            &spExact, &seh);
    if (seh == 0) ++appliedLods;
  }

  if (appliedLods == 0) {
    req->ok = false;
    req->error = "ShowMaterialSection raised an exception on all LODs.";
    req->jsonResponse = json{{"ok", false}, {"error", req->error}}.dump();
    return;
  }

  {
    std::lock_guard<std::mutex> pLock(g_pieceOverrideMutex);
    if (visible) {
      auto it = g_hiddenPieceSlots.find(targetComp);
      if (it != g_hiddenPieceSlots.end()) {
        it->second.erase(slotIndex);
        if (it->second.empty()) g_hiddenPieceSlots.erase(it);
      }
    } else {
      g_hiddenPieceSlots[targetComp].insert(slotIndex);
    }
    RefreshWatchedAnimInstancesLocked(&cache);
  }

  req->ok = true;
  req->jsonResponse = json{{"ok", true}, {"visible", visible}}.dump();
}

void ExecuteResetPiecesDirect(PakOpRequest* req) {
  if (!req) return;
  std::string initErr;
  if (!EnsureLiveRefreshEngineReady(initErr)) {
    req->ok = false;
    req->error = initErr;
    req->jsonResponse = json{{"ok", false}, {"error", initErr}}.dump();
    return;
  }

  ProbeRegionCache cache{};
  std::vector<uintptr_t> comps;
  CollectLiveCharacterSkinnedComps(comps, &cache);
  std::set<uintptr_t> liveSet(comps.begin(), comps.end());

  struct ShowAllMaterialSectionsParms { int32_t lodIndex = 0; };
  struct ShowMaterialSectionParms {
    int32_t materialId = 0;
    int32_t sectionIndex = 0;
    uint8_t bShow = 1;
    uint8_t pad[3]{};
    int32_t lodIndex = 0;
  };
  struct SetVisibilityParms {
    uint8_t bNewVisibility = 1;
    uint8_t bPropagateToChildren = 0;
  };

  int restored = 0;
  for (const auto& kv : g_hiddenPieceSlots) {
    if (liveSet.count(kv.first) == 0) continue;
    FnProcessEvent pe = GetObjectProcessEventFn(kv.first, &cache);
    if (!pe) continue;
    if (g_liveEngine.ufnShowAllMaterialSections) {
      for (int32_t lod = 0; lod < 4; ++lod) {
        ShowAllMaterialSectionsParms ap{lod};
        uint32_t seh = 0;
        SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(kv.first),
                                reinterpret_cast<void*>(g_liveEngine.ufnShowAllMaterialSections),
                                &ap, &seh);
      }
      restored += static_cast<int>(kv.second.size());
    } else if (g_liveEngine.ufnShowMaterialSection) {
      for (int32_t slot : kv.second) {
        for (int32_t lod = 0; lod < 4; ++lod) {
          ShowMaterialSectionParms sp{};
          sp.materialId = slot;
          sp.sectionIndex = slot;
          sp.bShow = 1;
          sp.lodIndex = lod;
          uint32_t seh = 0;
          SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(kv.first),
                                  reinterpret_cast<void*>(g_liveEngine.ufnShowMaterialSection),
                                  &sp, &seh);
        }
        ++restored;
      }
    }
  }
  if (g_liveEngine.ufnSetVisibility) {
    std::vector<uintptr_t> hiddenCompsCopy;
    {
      std::lock_guard<std::mutex> pLock(g_pieceOverrideMutex);
      hiddenCompsCopy.assign(g_hiddenPieceComps.begin(), g_hiddenPieceComps.end());
    }
    for (uintptr_t comp : hiddenCompsCopy) {
      if (liveSet.count(comp) == 0) continue;
      FnProcessEvent pe = g_origProcessEvent ? g_origProcessEvent : GetObjectProcessEventFn(comp, &cache);
      if (!pe) continue;
      SetVisibilityParms vp{1, 0};
      uint32_t seh = 0;
      SafeCallProcessEventSeh(pe, reinterpret_cast<void*>(comp),
                              reinterpret_cast<void*>(g_liveEngine.ufnSetVisibility), &vp, &seh);
      if (seh == 0) ++restored;
    }
  }

  {
    std::lock_guard<std::mutex> pLock(g_pieceOverrideMutex);
    g_hiddenPieceSlots.clear();
    g_hiddenPieceComps.clear();
    RefreshWatchedAnimInstancesLocked(&cache);
  }

  req->ok = true;
  req->jsonResponse = json{{"ok", true}, {"restored", restored}}.dump();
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
          {"unmountReady", HasUnmountHook()},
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
      bool refresh = cmdObj.value("refresh", true);
      LiveRefreshResult refreshRes{};
      bool ok = DispatchPakOpGameThread(PakOpRequest::Op::Mount, p.wstring(), prio, refresh, err, &refreshRes);
      return json{
          {"ok", ok},
          {"priority", prio},
          {"pakPath", WideToUtf8(p.wstring())},
          {"refreshedInPlace", refreshRes.ok},
          {"renamedPackages", refreshRes.renamedPackages},
          {"reloadedPackages", refreshRes.reloadedPackages},
          {"swappedComponents", refreshRes.swappedComponents},
          {"updatedMaterials", refreshRes.updatedMaterials},
          {"error", err},
      }
          .dump();
    }

    if (cmd == "unmount_hot") {
      std::string pakPathUtf8 = cmdObj.value("pakPath", "");
      std::string pakRelPathUtf8 = cmdObj.value("pakRelPath", "");
      fs::path p;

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

      std::string err;
      bool refresh = cmdObj.value("refresh", true);
      LiveRefreshResult refreshRes{};
      bool ok = DispatchPakOpGameThread(PakOpRequest::Op::Unmount, p.wstring(), 0, refresh, err, &refreshRes);
      return json{
          {"ok", ok},
          {"pakPath", WideToUtf8(p.wstring())},
          {"refreshedInPlace", refreshRes.ok},
          {"renamedPackages", refreshRes.renamedPackages},
          {"reloadedPackages", refreshRes.reloadedPackages},
          {"swappedComponents", refreshRes.swappedComponents},
          {"updatedMaterials", refreshRes.updatedMaterials},
          {"error", err},
      }
          .dump();
    }

    if (cmd == "refresh_live") {
      std::string err;
      LiveRefreshResult refreshRes{};
      bool ok = DispatchPakOpGameThread(PakOpRequest::Op::Refresh, L"", 0, true, err, &refreshRes);
      return json{
          {"ok", ok},
          {"refreshedInPlace", refreshRes.ok},
          {"renamedPackages", refreshRes.renamedPackages},
          {"reloadedPackages", refreshRes.reloadedPackages},
          {"swappedComponents", refreshRes.swappedComponents},
          {"updatedMaterials", refreshRes.updatedMaterials},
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

    if (cmd == "list_pieces") {
      std::string err;
      std::string jsonResp;
      bool ok = DispatchPakOpGameThread(
          PakOpRequest::Op::ListPieces, L"", 0, false, err, nullptr, rawLine, &jsonResp);
      if (!jsonResp.empty()) return jsonResp;
      return json{{"ok", ok}, {"error", err}}.dump();
    }

    if (cmd == "set_piece") {
      std::string err;
      std::string jsonResp;
      bool ok = DispatchPakOpGameThread(
          PakOpRequest::Op::SetPiece, L"", 0, false, err, nullptr, rawLine, &jsonResp);
      if (!jsonResp.empty()) return jsonResp;
      return json{{"ok", ok}, {"error", err}}.dump();
    }

    if (cmd == "reset_pieces") {
      std::string err;
      std::string jsonResp;
      bool ok = DispatchPakOpGameThread(
          PakOpRequest::Op::ResetPieces, L"", 0, false, err, nullptr, rawLine, &jsonResp);
      if (!jsonResp.empty()) return jsonResp;
      return json{{"ok", ok}, {"error", err}}.dump();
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

    DWORD timeoutMs = 20000;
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
          g_mountFuncStart = targetAddr;
          g_matchedTargets.push_back(id);
        }
      } else if (action == "hook_unmount") {
        if (MH_CreateHook(reinterpret_cast<void*>(targetAddr), reinterpret_cast<void*>(&Detour_FPakUnmountRaw), reinterpret_cast<void**>(&g_origUnmountRaw)) == MH_OK &&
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
        if (MH_CreateHook(reinterpret_cast<void*>(bounds.start), reinterpret_cast<void*>(&Detour_FPakUnmountDelegate), reinterpret_cast<void**>(&g_origUnmountDelegate)) == MH_OK &&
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
      WNDPROC origProc = g_origWndProc.load();
      if (g_gameHwnd && origProc && IsWindow(g_gameHwnd)) {
        SetWindowLongPtrW(g_gameHwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(origProc));
      }
      MH_Uninitialize();
    }
  }
  return TRUE;
}