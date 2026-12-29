@echo off
echo Starting SMB OS...

:: Start the FastAPI Backend in a new window
echo Starting Backend API on port 8000...
start cmd /k "cd backend && ..\venv\Scripts\activate && python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload"

:: Start the Frontend HTTP Server in a new window
echo Starting Frontend UI on port 3000...
start cmd /k "cd frontend && python -m http.server 3000"

:: Wait a couple of seconds for servers to start
timeout /t 3 /nobreak > nul

:: Open the browser
echo Opening browser...
start http://localhost:3000

echo Done! Keep the other command prompt windows open to keep the servers running.
pause
