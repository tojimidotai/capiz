// Test programs only: macOS hands out its own folder in /var/folders whatever TMPDIR says. This puts "the temporary folder" where TMPDIR points.
// And a test that crashes ends by itself, with its stack in the log: macOS would write a crash report into ~/Library, and no sandbox can refuse that.
#include <execinfo.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
static void crashed(int number) {
  void *stack[64]; const char say[] = "✗ the test program crashed:\n"; write(2, say, sizeof say - 1);
  backtrace_symbols_fd(stack, backtrace(stack, 64), 2); _exit(128 + number);
}
__attribute__((constructor)) static void quiet(void) {
  static char room[65536]; stack_t other = { .ss_sp = room, .ss_size = sizeof room }; sigaltstack(&other, NULL);
  struct sigaction act = { .sa_handler = crashed, .sa_flags = SA_ONSTACK | SA_RESETHAND };
  int all[] = { SIGILL, SIGTRAP, SIGABRT, SIGBUS, SIGSEGV, SIGFPE, SIGSYS };
  for (unsigned i = 0; i < sizeof all / sizeof *all; i++) sigaction(all[i], &act, NULL);
}
static size_t inside(int name, char *buf, size_t len) {
  const char *t = getenv("TMPDIR");
  if ((name == _CS_DARWIN_USER_TEMP_DIR || name == _CS_DARWIN_USER_CACHE_DIR) && t && *t) {
    size_t need = strlen(t) + 1; if (buf && len) strlcpy(buf, t, len); return need; }
  return confstr(name, buf, len);
}
// Foundation writes safely (new file, then rename) in the same folder, unless it thinks it is in Apple's app sandbox. Our box is not that one, and it stays shut.
extern int sandbox_check(pid_t, const char *, int, ...);
static int unboxed(pid_t pid, const char *op, int type, ...) { return 0; }
__attribute__((used, section("__DATA,__interpose"))) static struct { const void *new_, *old; } swap[] = { { (const void *)inside, (const void *)confstr }, { (const void *)unboxed, (const void *)sandbox_check } };
