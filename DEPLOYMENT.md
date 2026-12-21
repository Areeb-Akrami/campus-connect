# Campus Connect on your phone

Production uses one email and password sign-in. CAMPUS_ACCESS_PASSWORD is an invitation code for new accounts. Set a different CAMPUS_ADMIN_PASSWORD of at least 20 characters for the first startup. The initial administrator on a fresh database is maya.sen@campus.edu. Credentials and state are stored in /app/.data/campus.sqlite. Keep registration private until shared study data, quotas and remaining resource permissions have been audited. Local demo profiles have no production passwords.

## Deploy with Docker Compose

1. Use a persistent Linux host with Docker Compose and a DNS name pointing to that host. Allow inbound web traffic on ports 80 and 443. Keep the application and worker ports private. Hosting, domains and API usage can cost money.
2. Copy the source tree including Dockerfile, compose.yaml, Caddyfile, .dockerignore, the lockfile, production.ts, src and local-tutor. Exclude .env files, node_modules and .data from source control and public uploads.
3. On the host, create a private `.env.production` next to compose.yaml. Fill in the exact lower-case HTTPS origin without a trailing slash and use a unique random password of at least 20 characters. Set provider keys only on the host. Never prefix secrets with VITE_. Replace any credentials previously shared in messages.

```dotenv
CAMPUS_ORIGIN=https://campusconnect.areebakrami.me
CAMPUS_ACCESS_PASSWORD=
CAMPUS_ADMIN_PASSWORD=
GEMINI_API_KEY=
GNANI_API_KEY=
```

4. Validate and start from the project folder. The second command pulls images and installs locked Node dependencies and Python PDF tools inside the image. This has not been run on your computer.

```sh
docker compose --env-file .env.production config --quiet
docker compose --env-file .env.production up -d --build
```

5. Open the HTTPS address on your phone and sign in. The session lasts 12 hours or until the server restarts. Use **Lock workspace** to sign out. Teacher registration requires administrator approval.

## Existing books and stored work

The Compose volume named workspace holds /app/.data. A new volume starts with demo data. To migrate, stop writes on the original computer, back up its entire .data folder, and transfer the contents privately to the empty volume with the application stopped. Retain the nested folders and grant the container's node user read/write access. Restart the application after the copy. Never publish these files in the image. Back up the volume before updates and avoid deleting volumes during redeployment.

Run one app process and one replica. Uploads, extracted diagrams and indexes use local storage. In-progress jobs and browser-only chat threads are not synced across devices. Export chats before refreshing. AI providers, alerts, Qdrant and other optional integrations need their own host settings from .env.example. The server cannot use a service on your laptop through localhost.

## Other hosting providers

Use the Dockerfile as a long-running web service with private writable storage mounted at /app/.data, or use Node 24 with dev dependencies (tsx), Python under both python and python3, [PyMuPDF](https://pypi.org/project/PyMuPDF/1.26.7/) and [Pillow](https://pypi.org/project/pillow/12.2.0/). Build with npm run build and serve with npm start. Check /healthz. Keep the app behind an HTTPS proxy that preserves Host and overwrites X-Forwarded-Proto with https. Allow streaming responses and long uploads. Do not expose the internal Node port to the internet. Static hosting alone cannot run the API.

## Voice and optional video

- Allow microphone permission, then tap Start voice lesson. Gnani uses the server's GNANI_API_KEY and credits. Browser speech and dictation depend on the device. Text remains available.
- For Kokoro, mount a compatible Linux environment and its licensed model files, set KOKORO_HOME to their directory and KOKORO_PYTHON to its Python executable. The voice worker needs kokoro-v1.0.int8.onnx and voices-v1.0.bin. A Windows virtual environment cannot be reused on Linux.
- AIAvatar requires a separate running model service, compatible hardware and a licensed identity. Follow [the media setup](local-tutor/README.md). Use an authorized identity explicitly. The optional worker is single-session. Run it in the same network namespace as Node (for example a separate pre-provisioned worker with Compose network_mode service:campus) on 127.0.0.1:8010 with --campus-port 3000. Set CAMPUS_AVATAR=1 on the web service only when it is ready.
- For remote video behind NAT, supply CAMPUS_TURN_URL, CAMPUS_TURN_USER and CAMPUS_TURN_PASSWORD to both services. Use dedicated limited TURN credentials because the signed-in browser receives them for WebRTC. Do not expose port 8010. The default image includes no video models, relay or GPU drivers.

## Verify before relying on it

Try a private browser window to confirm that the workspace is locked. Unlock on your phone, upload a test PDF, ask a question, open a source, and download the chat PDF. Reload after a server restart and check that the textbook is still there. Test the mic, voice replay, interruption and optional video on Wi-Fi and mobile data. If audio is blocked, allow access and tap Play. Check provider limits before bulk requests.
