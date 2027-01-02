// Runs a command whose input is a real terminal, as for a person. What is written to stdin is typed there.
// Node cannot open one by itself. Python can, and both CI systems have it.
export const terminal = (argv: string[]) => ['python3', '-c', `
import os, pty, signal, subprocess, sys, threading
keyboard, screen = pty.openpty()
child = subprocess.Popen(sys.argv[1:], stdin=screen)
os.close(screen)
signal.signal(signal.SIGTERM, lambda *_: child.terminate())
def typing():
    while data := os.read(0, 1024): os.write(keyboard, data)
threading.Thread(target=typing, daemon=True).start()
code = child.wait()
sys.stdout.flush()
os._exit(code if code >= 0 else 128 - code)
`, ...argv]
