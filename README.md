# PySprout Arena

## An experiment in vibecoding

This repo is an attempt to see if vibecoding can meaningfully produce educational resources for the classroom. 

Hours spent so far: 3.15
Daily token use so far: 101%

Below is all the robot's. 

---


## Start on the local network

Requirements: Node.js 22+ and Python 3.

```powershell
npm install
npm run dev:lan
```

Open `http://localhost:3000` on the host computer. Other devices on the same network can use `http://HOST-IP:3000`. If Windows Firewall asks, allow access only on private networks.

The web app talks to the judge on port `8789`, so both TCP ports `3000` and `8789` must be reachable from student devices.

## What the judge enforces

- A fresh Python process for every test case
- Public question wording and examples stored in `question-bank/questions.json`
- Hints, solutions and anonymous hidden tests stored separately in `question-bank/private.json`
- 2-second wall-clock limit per case
- 64 MB monitored working-set limit per case
- 64 KB output limit per case
- Four concurrent submissions maximum
- No Python imports, file access, network access, or child processes
- Source payload limit of 20 KB

This is a deliberately restricted beginner-Python environment, not a full Python REPL. The safeguards are appropriate for a trusted classroom LAN, but are not a substitute for containers or microVMs when accepting untrusted internet traffic.

## Student progress

Each browser saves its own completed-question list, earned XP, daily streak dates,
unlocked help and the latest code draft for every question. The **All questions**
section lets students return to any draft or completed problem. Clearing browser
site data resets that student's progress.

The question feed never sends internal concept labels, hidden test inputs, hidden
expected outputs, or hidden-test diagnostic output to the browser.
