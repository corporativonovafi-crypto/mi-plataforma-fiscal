---
description: Build the complete project
---

# Build Project

Follow these steps to build the Web project setup:

**Note for Windows Users**: We've set up NVM on the `C:\Users\JUANGE~1\AppData\Local\nvm` short path to fix spaces in user profile name in NVM variables for Windows.

1.  Make sure Node.js v24.14.1 is active (Using NVM):
    // turbo
    `nvm use 24.14.1`

2.  Install dependencies (Windows requires bypassing ExecutionPolicy if running via Powershell):
    // turbo
    `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass; npm install`

3.  Typecheck codebase to prevent build issues:
    // turbo
    `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass; npm run typecheck`

4.  Compile and build the project:
    // turbo
    `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass; npm run build`
