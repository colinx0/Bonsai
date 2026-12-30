# Bonsai

A study app for CS students and software engineers. Add your material, see what you know on a map, and work through short rounds of testing, lessons, questions and practice.

## Run it

You need Node 24 or newer.

```powershell
npm install
npm run dev
```

Open http://localhost:5173. To run the built version instead, use `npm run build`, then `npm start`, and open http://localhost:4870.

## Connect a free AI

The sample project works right away with content written by hand. To study your own material, add a key:

1. Get a free key at https://aistudio.google.com/apikey. No credit card is needed.
2. Copy `.env.example` to `.env`.
3. Set `GEMINI_API_KEY` to your key and restart Bonsai.

Two optional backups are described in `.env.example`: Groq's free plan (text only) and Ollama, which runs on your own computer.

Things to know about the free Gemini tier:

- Google may use what you send to improve its products. Don't upload anything private or anything you aren't allowed to share. Use Ollama alone if that matters to you.
- You must be 18 or older. If you offer the app to people in the EEA, UK or Switzerland, Google requires a paid tier.
- There are daily limits. Bonsai moves to another free model when one runs out, and tells you if they all have. Keep billing off on the key's Google project so it can't cost anything.

## How it works

| Panel | What it does |
| --- | --- |
| Sources | Takes files, pasted text, links, YouTube videos and Wikipedia articles. This is also where you pick Exam Prep or Skill Acquisition. |
| Stats | Shows a predicted grade or a mastery score, plus the map. Bubbles fill from the inside as you improve. The map goes four to six levels deep, and you can zoom in on any branch. |
| Journey | Repeats four phases: Test, Learn, Fill Gaps, Practice. "I learned Offline" adds work you did elsewhere. |

Lesson visuals are checked before you see them:

- **Graphs and data structures:** 27 algorithms are built in. The AI picks one and an input, and real code works out every step.
- **Code:** each program runs in a sandbox first, and the lesson uses the recorded steps. A program that fails is left out.
- **Diagrams:** images come from Wikimedia Commons. The AI locates each part twice, and the red pointer appears only where both tries agree.

The predicted grade is an estimate based on your answers, not a promise.

## Security

- The server only listens on your own computer unless you change `HOST`.
- Passwords are hashed with scrypt. Session cookies can't be read by scripts and are only sent from Bonsai itself.
- Requests are checked for origin and ownership, and are rate limited. The page can't load outside scripts.
- Links are blocked from reaching private network addresses. File types are checked by content, not name.
- AI written code runs in a separate process with no access to your keys, and stops after 30 seconds.
- Correct answers stay on the server until you hand in your work.

If you host it for others, put it behind HTTPS, set `APP_ORIGINS`, and turn off `ALLOW_SIGNUPS` once accounts exist.

## Your data

Everything is stored in `.bonsai` inside your user folder, outside OneDrive so syncing can't damage the database. Set `BONSAI_DATA_DIR` to move it.

## Limits

- Files can be up to 18 MB.
- Code walkthroughs run Python only.
- Lessons and chat replies are read by Gemini's free voices, using the same key. The free tier only allows a handful of recordings a day per voice model. After that, your browser's own voice takes over, and with no voice at all you get captions.
- Talking to the tutor uses your browser's speech service, which may send audio to its maker.

## Check it

```powershell
npm test
npm run typecheck
```
