cmake_minimum_required(VERSION 3.24)
project(SilveriumRuntime LANGUAGES CXX C)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

include(FetchContent)

FetchContent_Declare(
  minhook
  GIT_REPOSITORY https://github.com/TsudaKageyu/minhook.git
  GIT_TAG v1.3.4
)
FetchContent_Declare(
  nlohmann_json
  URL https://github.com/nlohmann/json/releases/download/v3.11.3/json.tar.xz
)
FetchContent_MakeAvailable(minhook nlohmann_json)

add_library(SilveriumRuntime SHARED
  SilveriumRuntime.cpp
)

set_target_properties(SilveriumRuntime PROPERTIES
  OUTPUT_NAME "SilveriumRuntime"
  SUFFIX ".asi"
  PREFIX ""
)

target_compile_definitions(SilveriumRuntime PRIVATE
  WIN32_LEAN_AND_MEAN
  NOMINMAX
  UNICODE
  _UNICODE
)

target_link_libraries(SilveriumRuntime PRIVATE
  minhook
  nlohmann_json::nlohmann_json
  advapi32
  bcrypt
  user32
  ws2_32
)

if(MINGW)
  if(CMAKE_CXX_COMPILER_ID MATCHES "Clang")
    target_compile_options(SilveriumRuntime PRIVATE
      -fms-extensions
    )
  endif()
  target_link_options(SilveriumRuntime PRIVATE
    -static
    -static-libgcc
    -static-libstdc++
  )
endif()