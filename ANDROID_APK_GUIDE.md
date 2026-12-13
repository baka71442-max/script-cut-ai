# ScriptCut AI — Free Android APK Build Guide (GitHub Actions)

Bina Android Studio install kiye **free mein `.apk` file** banane ke liye yeh simple steps follow karein:

## Step 1: Project ko GitHub par Upload karein
1. [github.com](https://github.com) par login karein (agar account nahi hai to free bana lein).
2. Top-right **`+` → New repository** par click karein, naam dein `scriptcut-ai` (Public ya Private kuch bhi rakh sakte hain) aur **Create repository** dabayein.
3. AI Studio se is project ko **GitHub par push / export** kar dein (ya project ZIP download karke GitHub repo mein upload kar dein).
   - Dhyan rakhein ki `.github/workflows/build-android-apk.yml` file repo mein zaroor ho.

## Step 2: GitHub Actions mein APK Build Chalayein
1. GitHub par apni `scriptcut-ai` repository kholein.
2. Upar **Actions** tab par click karein.
3. Left side mein **Build ScriptCut AI Android APK** select karein.
4. Agar build apne aap shuru nahi hua ho, to **Run workflow → Run workflow** button par click karein.
5. Lagbhag **3 se 5 minute** wait karein jab tak green tick (✅) na aa jaye.

## Step 3: `.apk` Download aur Phone par Install karein
1. Completed workflow run par click karein.
2. Neeche **Artifacts** section mein **`ScriptCut-AI-Android-APK`** par click karke ZIP download karein.
3. ZIP extract karein — andar **`ScriptCut-AI.apk`** milegi.
4. Is `.apk` ko apne Android phone par copy karke tap karein aur **"Install from unknown sources"** allow karke install kar lein.

---

## Mobile App Tips
- **Pehli baar Transcription:** Pehli baar **Analyze Video** dabane par open-source Whisper model (~40 MB) download hokar phone mein cache ho jata hai; uske baad offline bhi chalta hai.
- **MP4 Export on Phone:** Export poora hone par Android ka native **Save / Share** sheet khulega jahan se aap edited MP4 ko apne phone ke Files / Gallery / Drive / YouTube mein save ya share kar sakte hain.
- **Recommended Video Length on Phone:** Smooth mobile performance ke liye short/medium clips (lagbhag 5–10 min, 1080p) best rehte hain. Bahut bade 4K recordings ke liye laptop browser ya FFmpeg `.sh` script use karein.
