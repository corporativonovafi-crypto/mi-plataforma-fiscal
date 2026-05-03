---
description: Start the Next.js preview server to test the application locally
---

# Preview Project

Follow these steps to preview the web application locally:

1.  Make sure Node.js v24.14.1 is active (Using NVM):
    // turbo
    `nvm use 24.14.1`

2.  Start the Next.js development server (ExecutionPolicy bypass added for Windows environments):
    // turbo
    `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass; npm run dev`

Wait for the "Ready" log, and then visit `http://localhost:9002` to see the preview.
