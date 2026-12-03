# SeaShield boat tracker

React (Vite) + Firebase Realtime Database + Leaflet. The browser talks to Firebase directly; there is no backend.

## Setup
1. Firebase console: create a project, add a **Realtime Database**, and enable **Authentication > Anonymous**.
2. Paste `database.rules.json` into the database rules (anyone signed in can read/write; tighten before production).
3. `cp .env.example .env` and fill in your web app config values.
4. `npm install && npm run dev`

## Try it
- Click **Start demo**: four simulated boats (running 30x faster than real time) head for the boundary. Tick **Boats follow advice** to watch them steer clear.
- Open a second browser tab, enter a boat name under **Your boat** and click **Join**. You will get toast alerts when a boat within 5 nm crosses the boundary.
- On a phone, **Share GPS** publishes the real position, speed and heading.

## Data layout
- `/boats/{id}`: name, lat, lng, speed (kn), course, status, etaMin, distToEdgeNm, advice {course, turn}, updatedAt
- `/boundary`: ordered list of `{lat, lng}` corners (click "Save boundary to Firebase" once, then edit in the console)
- `/alerts/{pushId}`: kind (`warning` or `crossed`), boatId, boatName, recipients `{boatId: distanceNm}`, advice, createdAt

## How the logic works (`src/geo.js`)
- Each boat's own client checks it against the boundary on every position update and writes status and advice.
- **warning**: the boundary is less than 10 minutes ahead on the current course. Advice is the smallest turn (port or starboard) that clears it. Turn is positive for starboard.
- **outside**: advice is the course to the nearest boundary point, aimed slightly inside. Neighbors within 5 nm (`config.js`) get a `crossed` alert.
- Alerts only fire while the crossing boat's app is open, since the check runs in the browser. For unattended monitoring, move `publish()` into a Cloud Function.

## Deploy on Vercel

Keep `src/` beside `index.html` and `package.json` in GitHub. The Vite entry point is `src/main.jsx` (case-sensitive). If uploading from a ZIP, extract it first and upload the project contents, including the entire `src` folder.

Import the GitHub repository into Vercel. Select the folder containing `package.json` as the Root Directory, choose the Vite preset, use `npm run build` as the build command and `dist` as the output directory.

Before deploying, add the five variables listed in `.env.example` to the Vercel project, using the Firebase web app values from your local `.env`. Enable them for the deployment environments you use. Redeploy after changing a value because Vite embeds these values during the build.
