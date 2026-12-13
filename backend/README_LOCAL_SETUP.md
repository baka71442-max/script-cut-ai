# ScriptCut AI — Local Setup Guide (Windows)

This guide explains how to run **ScriptCut AI** completely locally on your computer using **Python 3.11**, **faster-whisper**, **RapidFuzz**, and **FFmpeg**.

- **100% Local & Free**: No paid APIs, no cloud uploads, no accounts.
- **Laptop Friendly**: Defaults to the `faster-whisper` **`base`** model running on **CPU (`int8`)**, designed to work smoothly on an 8 GB RAM Intel i5 laptop.
- **Important**: The online Google AI Studio Preview cannot run your local Python/Whisper/FFmpeg engine. To use real **Analyze Video** and **Export MP4**, run **both** the backend and frontend locally on your computer.

---

## Step 1: Install Python 3.11

1. Download **Python 3.11** (Windows 64-bit installer) from [python.org/downloads/release/python-3119](https://www.python.org/downloads/).
2. On the very first screen of the installer, **check the box**:
   - **`Add python.exe to PATH`**
3. Click **Install Now**.
4. Open **Command Prompt** (press Windows key, type `cmd`, press Enter) and verify:
   ```bat
   py -3.11 --version
   ```
   You should see `Python 3.11.x`.

---

## Step 2: Install FFmpeg

### Option A (Fastest — Windows `winget`)
Open Command Prompt and run:
```bat
winget install Gyan.FFmpeg
```
Then **close and reopen** Command Prompt.

### Option B (Manual Download)
1. Download the `ffmpeg-release-essentials.zip` build from [gyan.dev/ffmpeg/builds](https://www.gyan.dev/ffmpeg/builds/).
2. Extract it to `C:\ffmpeg`.
3. Add `C:\ffmpeg\bin` to your Windows **Environment Variables -> Path**.
4. Close and reopen Command Prompt.

### Verify FFmpeg
```bat
ffmpeg -version
```
You should see FFmpeg version information printed without errors.

---

## Step 3: Set Up the Python Backend (One-Time Setup)

Open Command Prompt inside the project folder, then navigate to `backend`:

```bat
cd backend
py -3.11 -m venv .venv
.venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt
```

Wait until all packages (`fastapi`, `uvicorn`, `faster-whisper`, `rapidfuzz`, `python-multipart`) finish installing.

---

## Step 4: Start the Local Backend

Double-click **`backend\run-backend.bat`** (or run it in Command Prompt):

```bat
run-backend.bat
```

You should see:
```text
Uvicorn running on http://127.0.0.1:8000
```

Test it in your browser by opening:
- `http://127.0.0.1:8000/health`

Leave this terminal window open while editing.

---

## Step 5: Run the Frontend Locally

Because browsers block cloud pages from talking to local `http://127.0.0.1:8000` services (and because your raw video files stay local), run the React frontend on your own computer too:

1. Install **Node.js 20+** from [nodejs.org](https://nodejs.org/) (if not already installed).
2. Open a **second** Command Prompt window in the **project root folder** (one level above `backend/`).
3. Install frontend packages and start the app:
   ```bat
   npm install
   npm run dev
   ```
4. Open **`http://localhost:3000`** in your browser.
5. Check the sidebar/workspace **Backend Status** indicator — it should now show **`Connected`**.

*(Optional)* If you ever run the backend on a different local port, create a `.env` file in the project root with:
```env
VITE_BACKEND_URL=http://127.0.0.1:8000
```

---

## How Analysis & Export Work Locally

1. **Create a project**, paste your script (optional), and select your local `.mp4` or `.mov` file.
2. Adjust video rotation if needed (**Rotate Left 90°**, **Rotate Right 90°**, **Reset Rotation**).
3. Open **4. Workspace** and click **Analyze Video**:
   - The frontend sends your video, pasted script, rotation, and settings strictly to `http://127.0.0.1:8000/analyze`.
   - FFmpeg extracts audio locally, `faster-whisper` (`base`, CPU `int8`) creates timestamped sentences + word timings, and `RapidFuzz` suggests **Keep**, **Review** (including repeated takes and long pauses), or **Remove**.
   - Nothing is deleted automatically — you review and edit every label yourself.
4. Open **5. Export** and click **Export MP4 via Local Backend**:
   - Sends **only** your user-approved **Keep** segments and rotation value to `http://127.0.0.1:8000/export`.
   - FFmpeg builds your rotated, trimmed MP4 locally and downloads it to your browser, then cleans up temporary files automatically.

---

## Troubleshooting

### 1. "FFmpeg not found"
- Close all Command Prompt windows after installing FFmpeg and open a fresh one so Windows reloads your `PATH`.
- Run `ffmpeg -version`. If it still says `'ffmpeg' is not recognized`, verify that the folder containing `ffmpeg.exe` (for example `C:\ffmpeg\bin`) is listed in **System Properties → Environment Variables → Path**.

### 2. "Backend: Offline" in the ScriptCut AI UI
- Make sure `backend\run-backend.bat` is running and shows `Uvicorn running on http://127.0.0.1:8000`.
- Click the **Refresh** button next to **Backend: Offline** in ScriptCut AI.
- Confirm you opened the **local frontend** (`http://localhost:3000`), not the online Google AI Studio Preview URL (browsers block HTTPS cloud pages from calling local HTTP `127.0.0.1` servers).
- Check that no other program is already using port `8000`.

### 3. First Whisper Model Download Takes a Moment
- The **very first time** you click **Analyze Video**, `faster-whisper` downloads the `base` model (~145 MB) from Hugging Face into your local cache folder (`%USERPROFILE%\.cache\huggingface\hub`).
- This one-time download requires an internet connection and may take 30–90 seconds depending on your connection speed.
- Every run after that loads directly from disk and works **100% offline**.
- If you want even faster processing on a slower laptop, you can set `set WHISPER_MODEL=tiny` before starting Uvicorn.
