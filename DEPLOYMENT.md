# Deploying PySprout

PySprout has two parts: the web app and a Python judge that runs student code. They must be deployed together. The Question Workshop is deliberately excluded from deployments and remains a local authoring tool.

## Local network deployment

Install Docker Desktop, then run this from the project folder:

```sh
docker compose up --build -d
```

Open `http://localhost:3000` on the host computer, or use that computer's local-network address from student devices. To use another port, set `PYSPROUT_PORT` before starting Docker Compose.

Stop it with:

```sh
docker compose down
```

The container runs without root privileges, with a read-only filesystem, no outbound network route, dropped Linux capabilities, and finite process and memory limits. Student submissions also receive CPU, output, and memory limits on Linux.

## Pre-deployment check

Run:

```sh
npm run deploy:check
```

This validates the question bank, runs every reference solution against every visible and hidden test, checks the application code, and creates the deployable web build.

## Public internet warning

This deployment is intended for a trusted classroom or local network. Do not expose it directly to the public internet. A public service needs authentication, rate limiting, monitoring, abuse controls, and a dedicated sandbox system for untrusted code. The current judge's container restrictions reduce risk but are not a sufficient public-internet security boundary.

The front end can be hosted separately only if `PYSPROUT_JUDGE_URL` points to a reachable judge service. Never put hidden tests or the private question bank in a public static host.
