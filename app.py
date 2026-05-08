import streamlit as st
import os
import re
import time
import cv2
import numpy as np
from deepface import DeepFace
import firebase_admin
from firebase_admin import credentials, firestore
import cohere
import base64
import pandas as pd
import json
from google.oauth2 import service_account
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from PIL import Image
import pyautogui
from datetime import datetime
import plotly.graph_objects as go
import plotly.express as px
import pytz
import traceback

os.environ["TF_ENABLE_ONEDNN_OPTS"] = "0"

# ─── Cohere API Key ──────────────────────────────────────────────────────────
COHERE_API_KEY = os.environ.get("COHERE_API_KEY") or st.secrets.get("cohere", {}).get("api_key", "")

# ─── Cohere Model — updated to a currently supported model ──────────────────
# command-r-plus was removed on Sep 15, 2025.
# Use command-r-plus-08-2024 or command-a-03-2025 (latest flagship).
COHERE_MODEL = "command-r-plus-08-2024"

# ─── Page config ─────────────────────────────────────────────────────────────
st.set_page_config(
    page_title="DUALPREP - Recruiter Dashboard",
    page_icon="👥",
    layout="wide",
)

# ─── CSS ─────────────────────────────────────────────────────────────────────
st.markdown(
    """
<style>
    [data-testid="stAppViewContainer"] {
        background: linear-gradient(180deg, #FFE6E6 0%, #B5C1E8 33%, #8B9BD9 66%, #1E2B6B 100%);
    }
    .stMarkdown, .stText, p, h1, h2, h3, label, div { text-align: left !important; }
    .stButton > button {
        text-align: center !important;
        background-color: #1E2B6B !important;
        color: white !important;
        border: none !important;
        border-radius: 4px !important;
        padding: 0.5rem 1rem !important;
        margin: 0.25rem 0 !important;
        transition: all 0.3s ease !important;
    }
    .stButton > button:hover { background-color: #8B9BD9 !important; }
    .stTextInput > div > div > input,
    .stTextArea > div > div > textarea {
        border-radius: 4px !important;
        border: 1px solid #8B9BD9 !important;
        background-color: rgba(255,255,255,0.9) !important;
    }
    .card {
        background-color: rgba(255,255,255,0.1);
        border-radius: 8px;
        padding: 20px;
        margin: 10px 0;
        border: 1px solid rgba(139,155,217,0.2);
    }
    .stTabs [data-baseweb="tab-list"] {
        background-color: rgba(255,255,255,0.1);
        border-radius: 4px;
        padding: 5px;
    }
    .stTabs [data-baseweb="tab"] { color: #1E2B6B !important; border-radius: 4px; }
    [data-testid="stMetricValue"] { color: #1E2B6B !important; font-weight: bold !important; }
    .stAlert { background-color: rgba(255,255,255,0.9) !important; border-radius: 4px !important; }
</style>
""",
    unsafe_allow_html=True,
)

# ─── Firebase ─────────────────────────────────────────────────────────────────
FIREBASE_CREDS_PATH = os.path.join(os.path.dirname(__file__), "r-interview-d4e63-firebase-adminsdk-fbsvc-849203e206.json")

@st.cache_resource
def init_firebase():
    """Initialize Firebase once and cache the client."""
    if not firebase_admin._apps:
        if not os.path.exists(FIREBASE_CREDS_PATH):
            st.error(f"Firebase credentials not found at: {FIREBASE_CREDS_PATH}")
            st.stop()
        cred = credentials.Certificate(FIREBASE_CREDS_PATH)
        firebase_admin.initialize_app(cred)
    return firestore.client()


db = init_firebase()

# ─── Session state defaults ───────────────────────────────────────────────────
_defaults = {
    "page": "main",
    "candidates": [],
    "recording_in_progress": False,
    "emotion_data": [],
    "questions": [],
    "current_profile": None,
}
for k, v in _defaults.items():
    if k not in st.session_state:
        st.session_state[k] = v


# ════════════════════════════════════════════════════════════════════════════════
# GOOGLE SHEETS
# ════════════════════════════════════════════════════════════════════════════════

GOOGLE_CREDS_PATH = os.path.join(os.path.dirname(__file__), "entery-d5d8e6632c03.json")


def setup_google_sheets_api():
    """Set up Google Sheets API."""
    try:
        if not os.path.exists(GOOGLE_CREDS_PATH):
            st.sidebar.error(f"Service-account file not found: {GOOGLE_CREDS_PATH}")
            return None
        creds = service_account.Credentials.from_service_account_file(
            GOOGLE_CREDS_PATH,
            scopes=[
                "https://www.googleapis.com/auth/spreadsheets.readonly",
                "https://www.googleapis.com/auth/drive.readonly",
            ],
        )
        return build("sheets", "v4", credentials=creds)
    except Exception as e:
        st.sidebar.error(f"Failed to initialise Google Sheets API: {e}")
        return None


def _find_col(headers, keywords):
    """Safe, case-insensitive column lookup. Returns index or -1."""
    for i, h in enumerate(headers):
        h_lower = h.strip().lower()
        if any(kw.lower() in h_lower for kw in keywords):
            return i
    return -1


def fetch_sheet_data(service, spreadsheet_id):
    """Fetch candidate rows from Google Sheets and sync to Firestore."""
    try:
        meta = service.spreadsheets().get(spreadsheetId=spreadsheet_id).execute()
        sheet_name = meta["sheets"][0]["properties"]["title"]

        result = (
            service.spreadsheets()
            .values()
            .get(spreadsheetId=spreadsheet_id, range=sheet_name)
            .execute()
        )
        rows = result.get("values", [])
        if not rows:
            st.error("No data found in the spreadsheet.")
            return []

        headers = rows[0]
        col_map = {
            "name":       _find_col(headers, ["name"]),
            "email":      _find_col(headers, ["email"]),
            "education":  _find_col(headers, ["education"]),
            "role":       _find_col(headers, ["job role", "role", "position"]),
            "skills":     _find_col(headers, ["skills"]),
            "experience": _find_col(headers, ["years", "experience"]),
        }

        st.sidebar.info(f"Headers detected: {headers}")
        st.sidebar.info(f"Column map: {col_map}")

        candidates = []
        for row in rows[1:]:
            row_data = row + [""] * (len(headers) - len(row))
            profile = {}
            for key, idx in col_map.items():
                profile[key] = (
                    row_data[idx].strip()
                    if 0 <= idx < len(row_data) and row_data[idx]
                    else "Unknown"
                )
            if profile["name"] and profile["name"] != "Unknown":
                db.collection("candidates").document(profile["name"]).set(profile)
                candidates.append(profile)

        return candidates

    except HttpError as e:
        status = e.resp.status if hasattr(e, "resp") else 0
        if status == 403:
            st.error("Permission Denied (403) – share the sheet with your service-account email.")
        elif status == 404:
            st.error("Spreadsheet not found (404) – check the URL / ID.")
        else:
            st.error(f"Google Sheets API error: {e}")
        return []
    except Exception as e:
        st.error(f"Error fetching spreadsheet data: {e}")
        return []


def extract_spreadsheet_id(sheet_url):
    """Pull the spreadsheet ID from a Google Sheets URL."""
    match = re.search(r"/d/([a-zA-Z0-9-_]+)", sheet_url)
    return match.group(1) if match else None


# ════════════════════════════════════════════════════════════════════════════════
# EMOTION / STRESS HELPERS
# ════════════════════════════════════════════════════════════════════════════════

def create_emotion_timeline(emotion_data):
    """Create Plotly timeline figures for stress and emotions."""
    try:
        df = pd.DataFrame(emotion_data)
        df["stress_value"] = df["stress_level"].map({"Low": 1, "Medium": 2, "High": 3}).fillna(0)
        df["readable_time"] = df["timestamp"].apply(
            lambda x: datetime.fromtimestamp(x).strftime("%H:%M:%S")
        )

        stress_fig = go.Figure()
        stress_fig.add_trace(
            go.Scatter(
                x=df["readable_time"],
                y=df["stress_value"],
                mode="lines+markers",
                name="Stress Level",
                line=dict(color="red", width=2),
                marker=dict(size=8, color="darkred"),
            )
        )
        stress_fig.update_layout(
            title="Candidate Stress Level Timeline",
            xaxis_title="Interview Time",
            yaxis_title="Stress Level",
            yaxis=dict(tickvals=[1, 2, 3], ticktext=["Low", "Medium", "High"]),
            height=400,
            margin=dict(l=50, r=50, t=80, b=50),
        )

        emotion_fig = None
        emotion_columns = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"]
        available = [c for c in emotion_columns if c in df.columns]
        if available:
            emotion_fig = go.Figure()
            for em in available:
                emotion_fig.add_trace(
                    go.Scatter(x=df["readable_time"], y=df[em], mode="lines", name=em.capitalize())
                )
            emotion_fig.update_layout(
                title="Emotion Intensity Timeline",
                xaxis_title="Interview Time",
                yaxis_title="Intensity",
                yaxis=dict(range=[0, 1]),
                height=400,
                margin=dict(l=50, r=50, t=80, b=50),
            )

        return stress_fig, emotion_fig, df

    except Exception as e:
        st.error(f"Error creating timeline: {e}")
        return go.Figure(), None, pd.DataFrame()


def detect_stress(image):
    """Run DeepFace emotion analysis and map to stress level."""
    try:
        img_bgr = cv2.cvtColor(np.array(image), cv2.COLOR_RGB2BGR)
        result = DeepFace.analyze(img_bgr, actions=["emotion"], enforce_detection=False)

        if isinstance(result, list) and result:
            emotion_data = result[0].get("emotion", {})
            dominant = result[0].get("dominant_emotion", "neutral")
        else:
            emotion_data, dominant = {}, "neutral"

        if dominant in ["fear", "sad", "angry"]:
            stress_level, stress_value = "High", 3
        elif dominant in ["neutral", "surprise"]:
            stress_level, stress_value = "Medium", 2
        else:
            stress_level, stress_value = "Low", 1

        analysis = {
            "timestamp": int(time.time()),
            "emotion": dominant,
            "stress_level": stress_level,
            "stress_value": stress_value,
        }
        for em, score in emotion_data.items():
            analysis[em] = round(score / 100, 4)

        return analysis, img_bgr

    except Exception as e:
        return {
            "timestamp": int(time.time()),
            "emotion": "unknown",
            "stress_level": "Unknown",
            "stress_value": 0,
            "error": str(e),
        }, None


def capture_and_analyze_stress():
    """Take a screenshot and run stress detection on it."""
    screenshot = pyautogui.screenshot()
    screenshot_rgb = cv2.cvtColor(np.array(screenshot), cv2.COLOR_BGR2RGB)
    analysis, processed_image = detect_stress(screenshot_rgb)
    if processed_image is not None:
        _, buffer = cv2.imencode(".jpg", processed_image)
        analysis["image"] = base64.b64encode(buffer).decode("utf-8")
    return analysis


# ════════════════════════════════════════════════════════════════════════════════
# COHERE — INTERVIEW QUESTION GENERATION
# FIX: Updated model from deprecated "command-r-plus" to "command-r-plus-08-2024"
# ════════════════════════════════════════════════════════════════════════════════

def _init_cohere_client():
    """Initialize and return a Cohere ClientV2 instance."""
    return cohere.ClientV2(api_key=COHERE_API_KEY)


def generate_interview_questions(profile):
    """
    Generate 5 tailored interview questions via Cohere Chat API.
    Shows only minimal status messages — no debug steps.
    """
    if not profile:
        st.warning("⚠️ No candidate profile selected.")
        return ["Please select a candidate profile first."]
 
    name = profile.get("name", "Unknown")
    role = profile.get("role", "N/A")

    # ── Step 2: Build prompt ─────────────────────────────────────────────────
    prompt = (
        f"You are an expert technical interviewer. Generate exactly 5 interview questions "
        f"for a candidate with the following profile:\n\n"
        f"**Position:** {profile.get('role', 'N/A')}\n"
        f"**Years of Experience:** {profile.get('experience', 'N/A')}\n"
        f"**Key Skills:** {profile.get('skills', 'N/A')}\n"
        f"**Education:** {profile.get('education', 'N/A')}\n\n"
        f"Requirements:\n"
        f"- Generate exactly 5 questions\n"
        f"- Number them 1 through 5\n"
        f"- Each question on its own line\n"
        f"- Tailor difficulty to the candidate's experience level\n"
        f"- Focus on technical competencies and problem-solving\n\n"
        f"Generate the interview questions now:"
    )
 
    # ── Call Cohere API ───────────────────────────────────────────────────────
    try:
        co = _init_cohere_client()
        response = co.chat(
            model=COHERE_MODEL,
            messages=[{"role": "user", "content": prompt}],
        )
    except Exception as api_error:
        err = str(api_error).lower()
        if "unauthorized" in err or "401" in err:
            st.error("❌ Invalid or expired Cohere API key.")
        elif "rate limit" in err or "429" in err:
            st.error("❌ Rate limit reached — please wait and retry.")
        elif "timeout" in err or "connection" in err:
            st.error("❌ Connection issue — check your internet connection.")
        else:
            st.error(f"❌ API error: {api_error}")
        return get_fallback_questions(profile)
 
    # ── Parse response ────────────────────────────────────────────────────────
    try:
        content_blocks = getattr(response.message, "content", [])
        if not content_blocks:
            return get_fallback_questions(profile)
 
        response_text = content_blocks[0].text.strip()
        if not response_text:
            return get_fallback_questions(profile)
 
        # Primary parser: numbered lines
        questions = []
        for line in response_text.split("\n"):
            line = line.strip()
            if not line:
                continue
            if re.match(r"^[1-9][.)]\s+", line) or re.match(r"^[1-9]\s+-\s+", line):
                questions.append(line)
 
        # Fallback: lines with '?' that are long enough
        if len(questions) < 3:
            questions = [l.strip() for l in response_text.split("\n") if len(l.strip()) > 30 and "?" in l]
 
        # Last-resort: sentence split
        if len(questions) < 3:
            sentences = re.split(r"(?<=[.!?])\s+", response_text)
            questions = [s.strip() for s in sentences if "?" in s and len(s.strip()) > 20]
 
        if not questions:
            return get_fallback_questions(profile)
 
        final_questions = questions[:5]
        if len(final_questions) < 5:
            fallback = get_fallback_questions(profile)
            final_questions = (final_questions + fallback)[:5]
 
        # Re-number consistently
        cleaned = []
        for i, q in enumerate(final_questions, 1):
            q_clean = re.sub(r"^[0-9]+[.):\-]\s*", "", q).strip()
            cleaned.append(f"{i}. {q_clean}")
 
        return cleaned
 
    except Exception:
        return get_fallback_questions(profile)


def get_fallback_questions(profile):
    """Return sensible fallback questions when the API is unavailable."""
    role = profile.get("role", "this position")
    skills = profile.get("skills", "the required technologies")
    experience = profile.get("experience", "N/A")
    return [
        f"1. Can you describe your {experience} years of experience working with {skills}?",
        f"2. Tell me about a challenging {role} project you've worked on and how you overcame the obstacles.",
        f"3. How do you stay current with the latest developments and best practices in {role}?",
        "4. Describe a situation where you had to work under tight deadlines. How did you manage it?",
        f"5. What interests you most about this {role} position, and how do your skills align with our requirements?",
    ]


def test_cohere_connection():
    """Diagnostic tool — tests every stage of the Cohere integration."""
    st.write("## 🔬 Cohere API Diagnostic Test")
    st.write("---")

    # Test 1: API Key presence
    st.write("### Test 1: API Key")
    try:
        masked = COHERE_API_KEY[:10] + "..." + COHERE_API_KEY[-4:]
        st.success(f"✅ Key found: `{masked}` ({len(COHERE_API_KEY)} chars)")
    except Exception as e:
        st.error(f"❌ {e}")
        return

    # Test 2: Import
    st.write("### Test 2: Cohere Module")
    try:
        import cohere as _co
        st.success(f"✅ Imported — version {_co.__version__}")
    except Exception as e:
        st.error(f"❌ {e} — run `pip install --upgrade cohere`")
        return

    # Test 3: ClientV2
    st.write("### Test 3: ClientV2 Initialization")
    try:
        co = _init_cohere_client()
        st.success("✅ ClientV2 initialized")
    except Exception as e:
        st.error(f"❌ {e}")
        return

    # Test 4: Simple API call with current model
    st.write(f"### Test 4: API Call (model: {COHERE_MODEL})")
    try:
        with st.spinner("Pinging API…"):
            resp = co.chat(
                model=COHERE_MODEL,
                messages=[{"role": "user", "content": "Reply with exactly: 'API is working correctly'"}],
            )
        st.success("✅ API call succeeded!")
        st.write(f"**Response:** {resp.message.content[0].text}")
    except Exception as e:
        st.error(f"❌ {e}")
        return

    # Test 5: Full question generation
    st.write("### Test 5: Question Generation")
    test_profile = {
        "name": "Test Candidate",
        "role": "Software Engineer",
        "experience": "3",
        "skills": "Python, JavaScript",
        "education": "BS Computer Science",
    }
    try:
        with st.spinner("Generating test questions…"):
            qs = generate_interview_questions(test_profile)
        if qs and len(qs) == 5:
            st.success("✅ Question generation working!")
            for q in qs:
                st.write(q)
        else:
            st.warning(f"⚠️ Got {len(qs)} question(s) instead of 5.")
            st.write(qs)
    except Exception as e:
        st.error(f"❌ {e}")
        return

    st.write("---")
    st.success("🎉 All tests passed! Cohere integration is healthy.")


# ─── Navigation helpers ───────────────────────────────────────────────────────
def navigate_to_main():
    st.session_state["page"] = "main"


def navigate_to_analysis():
    st.session_state["page"] = "analysis"


# ════════════════════════════════════════════════════════════════════════════════
# SIDEBAR
# ════════════════════════════════════════════════════════════════════════════════
st.sidebar.title("Navigation")
if st.sidebar.button("Interview Dashboard"):
    navigate_to_main()
if st.sidebar.button("Video Analysis"):
    navigate_to_analysis()

st.sidebar.header("Candidate Profiles from Google Sheets")

sheet_url = st.sidebar.text_input(
    "Google Sheets URL",
    value="https://docs.google.com/spreadsheets/d/1QBP0g1aHlT-S8rjOObG18CGI2bdtjrR3B_pqIJeEDnc/edit?usp=sharing",
    help="URL of the Google Sheet containing candidate information",
)

if st.sidebar.button("Sync Candidate Profiles"):
    if sheet_url:
        with st.spinner("Syncing profiles from Google Sheets…"):
            try:
                sid = extract_spreadsheet_id(sheet_url)
                if not sid:
                    st.sidebar.error("Invalid Google Sheets URL.")
                else:
                    svc = setup_google_sheets_api()
                    if svc is None:
                        st.sidebar.error("Could not initialise Sheets API — check credentials.")
                    else:
                        candidates = fetch_sheet_data(svc, sid)
                        if candidates:
                            st.sidebar.success(f"Synced {len(candidates)} candidate(s)!")
                            st.session_state["candidates"] = candidates
                        else:
                            st.sidebar.warning("No candidates found in the spreadsheet.")
            except Exception as e:
                st.sidebar.error(f"Sync error: {e}")
    else:
        st.sidebar.warning("Please enter a Google Sheets URL.")

# Candidate selector
st.sidebar.subheader("Available Candidates")
if st.session_state["candidates"]:
    names = [c["name"] for c in st.session_state["candidates"] if c["name"] != "Unknown"]
    if names:
        sel_name = st.sidebar.selectbox("Select a candidate", options=names, index=0)
        sel_profile = next((c for c in st.session_state["candidates"] if c["name"] == sel_name), None)
        if sel_profile:
            st.session_state["current_profile"] = sel_profile
            st.sidebar.subheader("Selected Candidate Profile")
            for label, key in [
                ("Name", "name"), ("Email", "email"), ("Role", "role"),
                ("Education", "education"), ("Skills", "skills"), ("Experience", "experience"),
            ]:
                val = sel_profile.get(key, "N/A")
                suffix = " years" if key == "experience" else ""
                st.sidebar.write(f"**{label}:** {val}{suffix}")
    else:
        st.sidebar.info("No valid candidate names found. Check your Google Sheet format.")
else:
    st.sidebar.info("No candidates synced yet. Click 'Sync Candidate Profiles'.")

st.sidebar.markdown("---")
st.sidebar.subheader("🔧 Developer Tools")
if st.sidebar.button("🔬 Test Cohere API"):
    test_cohere_connection()


# ════════════════════════════════════════════════════════════════════════════════
# MAIN PAGE
# ════════════════════════════════════════════════════════════════════════════════
if st.session_state["page"] == "main":
    st.title("DualPrep — AI Interview Assistant")

    # ── Interview questions ────────────────────────────────────────────────────
    st.subheader("AI Interview Chatbot")
    if st.button("Generate Interview Questions"):
        if st.session_state.get("current_profile"):
            with st.spinner("🤖 Generating personalised questions…"):
                st.session_state["questions"] = generate_interview_questions(
                    st.session_state["current_profile"]
                )
                st.success("✅ Interview questions generated!")
        else:
            st.warning("No candidate selected. Please sync and select a candidate first.")

    if st.session_state.get("questions"):
        st.write("### Interview Questions:")
        for q in st.session_state["questions"]:
            st.write(q)

    # ── Video room ─────────────────────────────────────────────────────────────
    st.subheader("Video Interview Room")
    meeting_link = st.text_input("Enter Digital Samba Meeting Room Link:")
    if meeting_link:
        st.markdown(
            f'<iframe src="{meeting_link}" width="100%" height="600px" '
            'allow="camera; microphone; fullscreen; display-capture" style="border: none;"></iframe>',
            unsafe_allow_html=True,
        )
    else:
        st.warning("Enter a valid Digital Samba meeting room link to start the video interview.")

    # ── Stress analysis loop ───────────────────────────────────────────────────
    st.subheader("Automated Stress Level Detection")
    num_samples = st.number_input("Number of samples", min_value=1, max_value=20, value=5, step=1)

    if st.button("Start Automated Stress Level Analysis"):
        if not st.session_state.get("current_profile"):
            st.warning("Please select a candidate first.")
        else:
            st.write("Starting automated stress level analysis…")
            st.session_state["recording_in_progress"] = True
            st.session_state["emotion_data"] = []

            progress_bar = st.progress(0)
            stop_container = st.container()
            stop_pressed = stop_container.button("Stop Analysis")
            analysis_container = st.container()

            try:
                for i in range(int(num_samples)):
                    if stop_pressed or not st.session_state.get("recording_in_progress", True):
                        st.warning("Analysis stopped by user.")
                        break

                    progress_bar.progress((i + 1) / int(num_samples))
                    analysis = capture_and_analyze_stress()

                    if analysis.get("emotion") not in ("Error", "unknown"):
                        st.session_state["emotion_data"].append(analysis)

                        with analysis_container:
                            cols = st.columns([2, 3])
                            with cols[0]:
                                if "image" in analysis:
                                    try:
                                        img_data = base64.b64decode(analysis["image"])
                                        img_arr = np.frombuffer(img_data, np.uint8)
                                        img = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
                                        if img is not None:
                                            st.image(
                                                cv2.cvtColor(img, cv2.COLOR_BGR2RGB),
                                                caption=f"Analysis {i + 1}",
                                                use_container_width=True,
                                            )
                                        else:
                                            st.warning("Could not decode image.")
                                    except Exception as e:
                                        st.error(f"Image display error: {e}")
                                else:
                                    st.warning("No image captured.")

                            with cols[1]:
                                st.write(f"### Sample {i + 1}")
                                st.write(f"**Emotion:** {analysis['emotion']}")
                                st.write(f"**Stress:** {analysis['stress_level']}")
                                lvl = analysis["stress_level"]
                                if lvl == "High":
                                    st.error("🔴 High Stress")
                                elif lvl == "Medium":
                                    st.warning("🟡 Medium Stress")
                                else:
                                    st.success("🟢 Relaxed")

                        # Persist to Firestore
                        try:
                            name = st.session_state["current_profile"]["name"]
                            db.collection("stress_analysis") \
                              .document(name) \
                              .collection("timeline") \
                              .document(str(analysis["timestamp"])) \
                              .set({k: v for k, v in analysis.items() if k != "image"})
                        except Exception as db_err:
                            st.error(f"Failed to save to database: {db_err}")
                    else:
                        with analysis_container:
                            st.error(f"Sample {i + 1} failed: {analysis.get('error', 'Unknown error')}")

                    time.sleep(3)
                else:
                    st.success("✅ Analysis complete! Visit the Video Analysis page for detailed results.")

            except Exception as e:
                st.error(f"Error during analysis: {e}")
                st.code(traceback.format_exc())
            finally:
                st.session_state["recording_in_progress"] = False
                progress_bar.empty()


# ════════════════════════════════════════════════════════════════════════════════
# ANALYSIS PAGE
# ════════════════════════════════════════════════════════════════════════════════
elif st.session_state["page"] == "analysis":
    st.title("Video Analysis Dashboard")

    if not st.session_state.get("emotion_data"):
        st.info("No interview data available. Please run an interview analysis first.")
        if st.button("Return to Interview Dashboard"):
            navigate_to_main()
    else:
        stress_fig, emotion_fig, timeline_df = create_emotion_timeline(st.session_state["emotion_data"])

        st.subheader("Stress Level Timeline")
        st.plotly_chart(stress_fig, use_container_width=True)
        st.markdown("---")

        if emotion_fig:
            st.subheader("Emotion Intensity Timeline")
            st.plotly_chart(emotion_fig, use_container_width=True)
            st.markdown("---")

        if "timestamp" in timeline_df.columns and len(timeline_df) > 1:
            st.subheader("Interview Timeline Navigator")

            ist = pytz.timezone("Asia/Kolkata")

            def to_ist(ts):
                return datetime.fromtimestamp(ts).astimezone(ist)

            min_ts = int(timeline_df["timestamp"].min())
            max_ts = int(timeline_df["timestamp"].max())

            selected_ts = st.slider(
                "Select a moment in the interview",
                min_value=min_ts,
                max_value=max_ts,
                value=min_ts,
            )
            closest = timeline_df.iloc[(timeline_df["timestamp"] - selected_ts).abs().argsort()[0]]

            st.subheader(f"Analysis at {to_ist(selected_ts).strftime('%H:%M:%S IST')}")
            st.markdown("---")

            col1, col2 = st.columns(2)
            with col1:
                st.write(f"Interview start: {to_ist(min_ts).strftime('%H:%M:%S IST')}")
                st.write(f"Interview end  : {to_ist(max_ts).strftime('%H:%M:%S IST')}")

                if "image" in closest and closest["image"]:
                    try:
                        img_data = base64.b64decode(closest["image"])
                        img_arr = np.frombuffer(img_data, np.uint8)
                        img = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
                        if img is not None:
                            st.image(
                                cv2.cvtColor(img, cv2.COLOR_BGR2RGB),
                                caption="Candidate at this moment",
                                use_container_width=True,
                            )
                        else:
                            st.warning("Could not decode image.")
                    except Exception as e:
                        st.error(f"Image display error: {e}")
                else:
                    st.info("No image available for this moment.")

            with col2:
                dom_em = closest.get("emotion", "Unknown").capitalize()
                stress_lv = closest.get("stress_level", "Unknown")
                st.write(f"### Dominant Emotion: {dom_em}")
                st.write(f"### Stress Level: {stress_lv}")

                if "stress_value" in closest:
                    gauge = go.Figure(
                        go.Indicator(
                            mode="gauge+number",
                            value=closest["stress_value"],
                            title={"text": "Stress Level"},
                            gauge={
                                "axis": {"range": [0, 3], "tickvals": [1, 2, 3], "ticktext": ["Low", "Medium", "High"]},
                                "bar": {"color": "darkblue"},
                                "steps": [
                                    {"range": [0, 1], "color": "green"},
                                    {"range": [1, 2], "color": "yellow"},
                                    {"range": [2, 3], "color": "red"},
                                ],
                            },
                        )
                    )
                    gauge.update_layout(height=300, margin=dict(l=20, r=20, t=50, b=20))
                    st.plotly_chart(gauge, use_container_width=True)
                else:
                    st.warning("Stress value data not available.")

            st.markdown("---")

            # Emotion pie chart
            st.subheader("Emotion Breakdown")
            em_keys = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"]
            em_vals = {k: float(closest.get(k, 0)) for k in em_keys if k in closest}

            if em_vals:
                pie = px.pie(
                    values=list(em_vals.values()),
                    names=list(em_vals.keys()),
                    title="Emotion Distribution",
                    color_discrete_sequence=px.colors.sequential.Plasma,
                )
                pie.update_layout(height=400, margin=dict(l=20, r=20, t=80, b=20))
                st.plotly_chart(pie, use_container_width=True)
            else:
                st.info("No emotion breakdown data available.")

            st.markdown("---")

            # Recruiter notes
            st.subheader("Recruiter Notes")
            if st.session_state.get("current_profile"):
                try:
                    cname = st.session_state["current_profile"]["name"]
                    note_ref = (
                        db.collection("stress_analysis")
                        .document(cname)
                        .collection("notes")
                        .document(str(int(closest["timestamp"])))
                    )
                    doc = note_ref.get()
                    existing = doc.to_dict().get("text", "") if doc.exists else ""
                    notes = st.text_area("Add notes about this moment:", value=existing, height=150)
                    if st.button("Save Notes"):
                        note_ref.set({"text": notes, "timestamp": int(closest["timestamp"])})
                        st.success("Notes saved!")
                except Exception as e:
                    st.error(f"Notes error: {e}")
            else:
                st.warning("No candidate selected. Please select one to add notes.")

            st.markdown("---")

            # PDF report
            st.subheader("Export Interview Analysis")
            if st.button("Generate Summary Report"):
                try:
                    from reportlab.lib.pagesizes import letter
                    from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
                    from reportlab.lib.styles import getSampleStyleSheet
                    import tempfile

                    cname = st.session_state["current_profile"]["name"]
                    summary = {
                        "candidate_name": cname,
                        "interview_date": datetime.fromtimestamp(timeline_df["timestamp"].min()).strftime("%Y-%m-%d"),
                        "interview_duration": f"{float((timeline_df['timestamp'].max() - timeline_df['timestamp'].min()) / 60):.1f} minutes",
                        "avg_stress_level": float(timeline_df["stress_value"].mean()),
                        "max_stress_level": int(timeline_df["stress_value"].max()),
                        "dominant_emotion": (
                            str(timeline_df["emotion"].mode()[0])
                            if "emotion" in timeline_df.columns and not timeline_df["emotion"].empty
                            else "Unknown"
                        ),
                        "stress_peaks": int(len(timeline_df[timeline_df["stress_value"] == 3])),
                        "relaxed_moments": int(len(timeline_df[timeline_df["stress_value"] == 1])),
                    }

                    db.collection("stress_analysis").document(cname).collection("reports").document("summary").set(summary)

                    with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as tmp:
                        pdf_path = tmp.name

                    rdoc = SimpleDocTemplate(pdf_path, pagesize=letter)
                    styles = getSampleStyleSheet()
                    content = []

                    content.append(Paragraph("Interview Summary Report", styles["Heading1"]))
                    content.append(Spacer(1, 12))
                    content.append(Paragraph("Candidate Information", styles["Heading2"]))
                    content.append(Spacer(1, 6))

                    tbl_style = TableStyle([
                        ("FONTNAME",      (0, 0), (-1, -1), "Helvetica"),
                        ("FONTSIZE",      (0, 0), (-1, -1), 10),
                        ("ALIGN",         (0, 0), (0, -1), "RIGHT"),
                        ("ALIGN",         (1, 0), (1, -1), "LEFT"),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ])

                    cand_tbl = Table(
                        [
                            ["Candidate Name:", summary["candidate_name"]],
                            ["Interview Date:", summary["interview_date"]],
                            ["Duration:", summary["interview_duration"]],
                        ],
                        colWidths=[150, 300],
                    )
                    cand_tbl.setStyle(tbl_style)
                    content.append(cand_tbl)
                    content.append(Spacer(1, 12))

                    content.append(Paragraph("Stress Analysis", styles["Heading2"]))
                    content.append(Spacer(1, 6))

                    stress_tbl = Table(
                        [
                            ["Average Stress Level:", f"{summary['avg_stress_level']:.2f}"],
                            ["Max Stress Level:",     str(summary["max_stress_level"])],
                            ["Dominant Emotion:",     summary["dominant_emotion"]],
                            ["High Stress Moments:",  str(summary["stress_peaks"])],
                            ["Relaxed Moments:",      str(summary["relaxed_moments"])],
                        ],
                        colWidths=[150, 300],
                    )
                    stress_tbl.setStyle(tbl_style)
                    content.append(stress_tbl)
                    content.append(Spacer(1, 24))

                    avg = summary["avg_stress_level"]
                    if avg > 2.5:
                        note = (
                            f"{cname} exhibited high stress levels throughout the interview. "
                            "Consider providing more preparation or a more comfortable environment."
                        )
                    elif avg > 1.5:
                        note = f"{cname} showed moderate stress with some peaks. Overall handling was adequate."
                    else:
                        note = (
                            f"{cname} maintained low stress levels throughout, "
                            "indicating good preparation and comfort with the process."
                        )

                    content.append(Paragraph("Analysis Note:", styles["Heading3"]))
                    content.append(Paragraph(note, styles["Normal"]))
                    content.append(Spacer(1, 30))
                    content.append(
                        Paragraph(
                            f"Report generated: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
                            styles["Italic"],
                        )
                    )

                    rdoc.build(content)

                    with open(pdf_path, "rb") as f:
                        b64_pdf = base64.b64encode(f.read()).decode("utf-8")

                    href = (
                        f'<a href="data:application/pdf;base64,{b64_pdf}" '
                        f'download="{cname}_interview_summary.pdf">📥 Download PDF Report</a>'
                    )
                    st.success("Summary report generated!")
                    st.markdown(href, unsafe_allow_html=True)

                except Exception as e:
                    st.error(f"Error generating report: {e}")
                    st.code(traceback.format_exc())