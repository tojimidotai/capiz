/* A small Ollama as a compiled program, for tests. Under Python the path of a program says nothing about who it is, so everything that depends on the path needs this
   one: built twice, in two folders, it is two programs that answer alike.

     fake_engine LOG [PORT [HOST]]

   HOST: 127.0.0.1, ::1, "all" (every address of the Mac, but only from this Mac itself), or "hidden": it takes 127.0.0.1 beside one that listens at "all", and then sends its
   listening socket to itself and leaves it there. So it gets every connection, and the socket is open in no process.

   Prints {"port": N, "pid": P}. It belongs to launchd and not to the caller, like a program that a person has opened. The log gets "path key-or-none" for each request. One
   model, llama3.2:3b, loaded, reads 32,768 tokens. Each of the two gets a log of its own, so a test sees who was asked. */
#include <arpa/inet.h>
#include <net/if.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <unistd.h>
#include <fcntl.h>

static const char *answer(const char *path) {
    if (!strcmp(path, "/")) return "Ollama is running";
    if (!strcmp(path, "/api/tags")) return "{\"models\":[{\"name\":\"llama3.2:3b\",\"details\":{\"context_length\":131072},\"capabilities\":[\"completion\"]}]}";
    if (!strcmp(path, "/api/ps")) return "{\"models\":[{\"name\":\"llama3.2:3b\",\"context_length\":32768}]}";
    return NULL;
}

static void hide(int one) {
    int ends[2];
    char byte = 0, room[CMSG_SPACE(sizeof one)];
    struct iovec piece = {&byte, 1};
    struct msghdr letter = {.msg_iov = &piece, .msg_iovlen = 1, .msg_control = room, .msg_controllen = sizeof room};
    struct cmsghdr *head = CMSG_FIRSTHDR(&letter);
    *head = (struct cmsghdr){.cmsg_len = CMSG_LEN(sizeof one), .cmsg_level = SOL_SOCKET, .cmsg_type = SCM_RIGHTS};
    memcpy(CMSG_DATA(head), &one, sizeof one);
    if (socketpair(AF_UNIX, SOCK_DGRAM, 0, ends) || sendmsg(ends[0], &letter, 0) < 0) _exit(1);
    close(one);
}

int main(int count, char **args) {
    const char *host = count > 3 ? args[3] : "127.0.0.1";
    int port = count > 2 ? atoi(args[2]) : 0, six = strchr(host, ':') != NULL, all = !strcmp(host, "all"), hidden = !strcmp(host, "hidden"), inside = if_nametoindex("lo0");
    if (count < 2 || port == 1234 || port == 8000 || port == 8080 || port == 9931 || port == 11434) return 2;
    if (fork()) _exit(0);
    setsid();
    if (fork()) _exit(0);
    while (getppid() != 1) usleep(1000);
    signal(SIGPIPE, SIG_IGN);

    int on = 1, server = socket(six ? AF_INET6 : AF_INET, SOCK_STREAM, 0);
    setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
    struct sockaddr_in four = {.sin_len = sizeof four, .sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(all ? INADDR_ANY : INADDR_LOOPBACK)};
    struct sockaddr_in6 sixth = {.sin6_len = sizeof sixth, .sin6_family = AF_INET6, .sin6_port = htons(port), .sin6_addr = IN6ADDR_LOOPBACK_INIT};
    if (all && setsockopt(server, IPPROTO_IP, IP_BOUND_IF, &inside, sizeof inside)) return 1;
    if (six ? bind(server, (void *)&sixth, sizeof sixth) : bind(server, (void *)&four, sizeof four)) { puts("{}"); return 1; }
    listen(server, 64);
    if (hidden) hide(server);
    socklen_t size = sizeof four;
    if (!six) { getsockname(server, (void *)&four, &size); port = ntohs(four.sin_port); }
    printf("{\"port\": %d, \"pid\": %d}\n", port, getpid());
    fflush(stdout);
    int null = open("/dev/null", O_RDWR);
    for (int fd = 0; fd < 3; fd++) dup2(null, fd);

    for (;;) {
        if (hidden) { sleep(60); continue; }
        int one = accept(server, NULL, NULL);
        if (one < 0) continue;
        char text[65536], path[256] = "?", out[4096];
        size_t got = 0;
        ssize_t n;
        /* The head is enough: what comes behind it is not read, and nobody here asks for it. */
        while (got < sizeof text - 1 && (n = read(one, text + got, sizeof text - 1 - got)) > 0) {
            got += n;
            text[got] = 0;
            if (strstr(text, "\r\n\r\n")) break;
        }
        text[got] = 0;
        sscanf(text, "%*s %255s", path);
        FILE *log = fopen(args[1], "a");
        if (log) { fprintf(log, "%s %s\n", path, strcasestr(text, "\nauthorization:") || strcasestr(text, "\nx-api-key:") ? "key" : "none"); fclose(log); }
        const char *body = answer(path);
        snprintf(out, sizeof out, "HTTP/1.1 %s\r\nContent-Length: %zu\r\nConnection: close\r\n\r\n%s", body ? "200 OK" : "404 Not Found", body ? strlen(body) : 0, body ? body : "");
        write(one, out, strlen(out));
        close(one);
    }
}
