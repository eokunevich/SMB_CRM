import subprocess
import webbrowser
import urllib.request
import time
import sys
import os

def find_project_root(start_dir):
    base_dir = start_dir
    while base_dir and not os.path.exists(os.path.join(base_dir, "venv")):
        parent = os.path.dirname(base_dir)
        if parent == base_dir:
            break
        base_dir = parent
    return base_dir

def wait_for_server(url, timeout_s=20):
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2):
                return True
        except Exception:
            time.sleep(0.5)
    return False

def main():
    if getattr(sys, 'frozen', False):
        exe_dir = os.path.dirname(sys.executable)
    else:
        exe_dir = os.path.dirname(os.path.abspath(__file__))

    base_dir = find_project_root(exe_dir)
    if not os.path.exists(os.path.join(base_dir, "venv")):
        print(f"Error: Could not find project root (missing 'venv') starting from {exe_dir}")
        input("Press Enter to exit...")
        return

    backend_dir = os.path.join(base_dir, "backend")
    frontend_dir = os.path.join(base_dir, "frontend")
    venv_python = os.path.join(base_dir, "venv", "Scripts", "python.exe")

    if not os.path.exists(venv_python):
        print(f"Error: Virtual environment not found at {venv_python}")
        print("Please ensure the environment is set up correctly.")
        input("Press Enter to exit...")
        return

    print("Starting SMB OS Backend on http://127.0.0.1:8000 ...")
    backend_process = subprocess.Popen(
        [venv_python, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"],
        cwd=backend_dir
    )

    print("Starting SMB OS Frontend on http://127.0.0.1:3000 ...")
    frontend_process = subprocess.Popen(
        [venv_python, "-m", "http.server", "3000", "--bind", "127.0.0.1"],
        cwd=frontend_dir
    )

    print("Waiting for servers to become ready...")
    backend_ok = wait_for_server("http://127.0.0.1:8000/", timeout_s=25)
    frontend_ok = wait_for_server("http://127.0.0.1:3000/", timeout_s=15)

    if not backend_ok:
        print("Warning: Backend did not respond within 25s. Check console logs above.")
    if not frontend_ok:
        print("Warning: Frontend did not respond within 15s. Check console logs above.")

    print("Opening browser at http://127.0.0.1:3000 ...")
    webbrowser.open("http://127.0.0.1:3000")

    print("\n" + "=" * 50)
    print("SMB OS is now running!")
    print("  App URL: http://127.0.0.1:3000")
    print("  API URL: http://127.0.0.1:8000/docs")
    print("Keep this window open to keep the application running.")
    print("Close this window (or press Ctrl+C) to stop.")
    print("=" * 50 + "\n")

    try:
        backend_process.wait()
        frontend_process.wait()
    except KeyboardInterrupt:
        print("Shutting down servers...")
        backend_process.terminate()
        frontend_process.terminate()

if __name__ == "__main__":
    main()
