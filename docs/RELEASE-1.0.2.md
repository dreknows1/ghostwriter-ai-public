# iPhone app 1.0.2 (build 28): steps on the Mac

You need: Xcode, Node, CocoaPods, and your Apple developer sign-in. Run each command
in Terminal, one at a time, and stop if one shows an error.

## 1. Get the code into a new folder

    git clone -b ios-1.0.2 https://github.com/dreknows1/ghostwriter-ai-public.git ~/SongGhost-1.0.2
    cd ~/SongGhost-1.0.2

If it says the folder already exists, go into it and run `git pull` instead.

## 2. Add the purchase key

The key that makes in-app purchases work is not in the shared code. Do one of these:

- Copy the `.env.local` file from the folder you built 1.0.1 in. This finds it (it shows
  only the file's location):

      grep -rl --include=".env*" --exclude-dir=node_modules VITE_REVENUECAT_IOS_KEY ~/conductor ~/Documents ~/Desktop 2>/dev/null

- Or make a new `.env.local` in `~/SongGhost-1.0.2` with one line,
  `VITE_REVENUECAT_IOS_KEY=` followed by the App Store key from RevenueCat
  (Project settings > API keys). It starts with `appl_`.

## 3. Build it and open Xcode

    npx pnpm@10 install --frozen-lockfile
    npx pnpm@10 run ios:sync
    npx cap open ios

The second command stops if the purchase key is missing.

## 4. Try it on your iPhone first

In Xcode: click **App** on the left > **Signing & Capabilities** > pick your team if none
is chosen. Plug in your iPhone, choose it at the top, and press the play button. Check:

- [ ] Sign in with Apple, and with email
- [ ] "Try it first" works without an account
- [ ] No Gemini key message, also with a community member account
- [ ] The story box and its questions stay above the keyboard
- [ ] Make a song. 10 credits come off, once
- [ ] "Same lyrics, new music" keeps every word. 1 credit comes off
- [ ] Make a cover. It fits the song, and 8 credits come off
- [ ] Save/share the cover, and open the song again from Discography
- [ ] Open in Suno, then paste the lyrics
- [ ] The pricing page shows the App Store prices

Test purchases in TestFlight (step 5): purchases there are free.

## 5. Send it to Apple

1. In Xcode choose **Any iOS Device** at the top, then **Product > Archive**.
2. **Distribute App > App Store Connect > Upload**.
3. In App Store Connect, wait for build 28 under **TestFlight**. Install it on your iPhone and
   buy the 50-credit pack to check that credits arrive.
4. Add version **1.0.2**, choose build 28, paste the text below, and press **Submit for Review**.

## What's New (paste into App Store Connect)

    Songs that sound more like you. Rudy now asks about the story first: who it's about, what they said, what's only theirs.

    • Same lyrics, new music: keep every word and get a new melody and sound
    • Cover art made from your song and your artist profile
    • Fresher titles and melodies from one song to the next
    • Easier password reset, plus fixes for typing with the keyboard open

## Rules

- Never merge `ios-1.0.2` into `main`. `main` is the live website.
- Apple requires apps to say when personal data goes to an outside AI company, and to ask
  first. The app's privacy page names OpenAI, but there is no "OK?" question before a story or
  profile picture is sent. Apple approved 1.0.1 without one, but a reviewer could still ask.
