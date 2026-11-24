"""Keep Ctrl+C local to the launcher instead of aborting PowerShell."""
import ctypes
import os
import msvcrt
import signal
import subprocess
import sys
import time
from pathlib import Path


def pnpm_command(action='start'):
    # Pass the shell command as a raw Windows command line. A list would apply
    # C-runtime escaping to quotes which cmd.exe does not understand.
    if action not in ('start', '--version'):
        raise ValueError('Unsupported launcher action')
    return '"' + os.environ.get('COMSPEC', 'C:/Windows/System32/cmd.exe') + '" /d /s /c call "%DEVWISP_LAUNCH_PNPM%" ' + action


def main():
    root = Path(__file__).resolve().parents[1]
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.GetStdHandle.restype = ctypes.c_void_p
    kernel.GetConsoleMode.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ulong)]
    kernel.SetConsoleMode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
    handle = kernel.GetStdHandle(-10)
    original = ctypes.c_ulong()
    if not kernel.GetConsoleMode(handle, ctypes.byref(original)):
        raise RuntimeError('An interactive Windows console is required.')
    child = None
    if not kernel.SetConsoleMode(handle, original.value & ~7):
        raise ctypes.WinError(ctypes.get_last_error())

    def stop():
        if child is None or child.poll() is not None:
            return
        try:
            child.send_signal(signal.CTRL_BREAK_EVENT)
            child.wait(timeout=12)
        except (OSError, subprocess.TimeoutExpired):
            if child.poll() is None:
                subprocess.run(['taskkill.exe', '/PID', str(child.pid), '/T', '/F'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                child.wait(timeout=10)

    try:
        while True:
            print('Starting DevWisp. Ctrl+C stops the service and opens the restart menu.', flush=True)
            environment = os.environ.copy()
            environment['DEVWISP_LAUNCH_PNPM'] = str(Path(sys.argv[1]).resolve())
            child = subprocess.Popen(pnpm_command(), env=environment,
                cwd=root, stdin=subprocess.DEVNULL, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
            while child.poll() is None:
                if msvcrt.kbhit():
                    key = msvcrt.getwch()
                    if key in (chr(0), chr(224)):
                        msvcrt.getwch()
                    elif key == chr(3):
                        print('Stopping DevWisp...', flush=True)
                        stop()
                        break
                time.sleep(.05)
            print('[R] Restart / [Q] Quit', flush=True)
            while True:
                key = msvcrt.getwch().lower()
                if key in ('q', chr(3)):
                    return
                if key == 'r':
                    break
    finally:
        stop()
        kernel.SetConsoleMode(handle, original.value)


if __name__ == '__main__':
    main()
