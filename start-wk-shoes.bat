@echo off
cd /d "%~dp0"
echo Compiling WK Shoes backend...
if not exist out mkdir out
javac -encoding UTF-8 -d out src\wkshoes\Json.java src\wkshoes\Security.java src\wkshoes\StoreRepository.java src\wkshoes\StoreService.java src\wkshoes\Server.java
if errorlevel 1 (
  echo Compilation failed! Make sure Java JDK 21+ is installed.
  pause
  exit /b 1
)
echo Starting WK Shoes server at http://localhost:8090 ...
echo Admin portal: http://localhost:8090/admin
start "" http://localhost:8090
java -cp out wkshoes.Server 8090
pause
