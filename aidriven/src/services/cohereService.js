// interviewService.js — Cohere REST API (browser-safe, no SDK)

const COHERE_API_URL = "https://api.cohere.ai/v1/generate";
const MODEL = "command";

// ─── API Key ──────────────────────────────────────────────────────────────────
const getApiKey = () => {
  const key =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_COHERE_API_KEY) ||
    (typeof process !== "undefined" && process.env?.VITE_COHERE_API_KEY) ||
    null;
  if (!key) throw new Error("Cohere API key not found. Set VITE_COHERE_API_KEY in your .env file.");
  return key;
};

// ─── State ────────────────────────────────────────────────────────────────────
let askedTopics = new Set();
let askedQuestions = new Set(); // tracks full question hashes to avoid repeats

export const resetTopics = () => {
  askedTopics.clear();
  askedQuestions.clear();
};

// ─── Phase logic ─────────────────────────────────────────────────────────────
const getPhase = (conversationHistory) => {
  if (!conversationHistory) return "intro";
  const lines = conversationHistory.split("\n").filter((l) => l.trim()).length;
  if (lines <= 2) return "behavioral";
  if (lines <= 6) return "technical";
  return "situational";
};

const phasePrompts = {
  intro: "Ask a warm, open-ended question about their background and what got them into this field.",
  behavioral: "Ask a behavioral question using STAR format (Situation, Task, Action, Result) related to their experience.",
  technical: "Ask a deep technical question specific to their domain and background that tests real understanding.",
  situational: "Present a real-world scenario or problem they might face in this role and ask how they would handle it.",
};

// ─── Core fetch helper ────────────────────────────────────────────────────────
const callCohere = async (prompt, { maxTokens = 180, temperature = 0.9 } = {}) => {
  const response = await fetch(COHERE_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model: MODEL,
      prompt,
      max_tokens: maxTokens,
      temperature,                  // higher = more varied output
      k: 50,                        // top-k sampling for diversity
      p: 0.95,                      // nucleus sampling
      frequency_penalty: 0.4,       // penalise reusing same words
      presence_penalty: 0.4,        // penalise reusing same topics
      stop_sequences: ["\n\n", "Interviewer:", "Candidate:", "Human:", "AI:"],
      return_likelihoods: "NONE",
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Cohere API error ${response.status}: ${err}`);
  }

  const data = await response.json();
  return data.generations[0].text.trim();
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
function extractMainTopic(question) {
  const stopWords = new Set([
    "what", "when", "where", "why", "how", "could", "would", "should",
    "about", "their", "your", "have", "that", "this", "with", "from",
    "tell", "share", "describe", "explain", "walk",
  ]);
  return question
    .toLowerCase()
    .split(/\s+/)
    .find((w) => w.length > 4 && !stopWords.has(w)) || "";
}

// Simple hash to detect near-duplicate questions
function simpleHash(str) {
  const words = str.toLowerCase().split(/\s+/).slice(0, 8).join(" ");
  return words;
}

function isDuplicate(question) {
  const hash = simpleHash(question);
  if (askedQuestions.has(hash)) return true;
  askedQuestions.add(hash);
  return false;
}

const fallbackTemplates = [
  (d) => `In your ${d} experience, how do you approach problems differently from your peers?`,
  (d) => `What emerging trend in ${d} do you think is most underrated right now?`,
  (d) => `How would you improve a typical ${d} workflow based on your experience so far?`,
  (d) => `What's the most creative solution you've built in a ${d} context?`,
  (d) => `If you were onboarding a junior ${d} professional, what's the first thing you'd teach them?`,
];

let fallbackIndex = 0;
function generateDynamicFallbackQuestion(domain) {
  const fn = fallbackTemplates[fallbackIndex % fallbackTemplates.length];
  fallbackIndex++;
  return `Thanks for sharing that. ${fn(domain)}`;
}

// ─── Retry wrapper — retries up to 2 times if output is duplicate/empty ───────
async function generateWithRetry(promptFn, domain, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // Slightly increase temperature on each retry for more variety
    const temperature = 0.85 + attempt * 0.08;
    try {
      const result = await callCohere(promptFn(attempt), { temperature });
      if (result && result.length > 10 && !isDuplicate(result)) {
        return result;
      }
    } catch (err) {
      if (attempt === maxRetries) throw err;
    }
  }
  return null; // caller handles fallback
}

// ─── Public API ───────────────────────────────────────────────────────────────

export const generateInterviewQuestion = async (domain, resumeText, conversationHistory = "") => {
  try {
    const question = await generateWithRetry((attempt) => {
      if (!conversationHistory) {
        return `You are an experienced AI interviewer for a ${domain} role.

Candidate Resume:
${resumeText}

Write a warm, personalised opening message and first interview question.
Rules:
- Start with exactly "Hi! "
- Show genuine enthusiasm
- Reference ONE specific detail from their resume
- End with an easy open-ended question about their experience
- Tone: friendly and conversational
- Do NOT repeat any of these topics: ${Array.from(askedTopics).join(", ") || "none yet"}
${attempt > 0 ? `- This is attempt ${attempt + 1}, make it distinctly different from a generic opener` : ""}

Opening message:`;
      }

      const phase = getPhase(conversationHistory);
      return `You are an experienced AI interviewer for a ${domain} role.

Candidate Resume:
${resumeText}

Interview conversation so far:
${conversationHistory}

Current interview phase: ${phase}
Phase goal: ${phasePrompts[phase]}
Topics already covered (DO NOT repeat): ${Array.from(askedTopics).join(", ") || "none yet"}

Write the next interview question. Rules:
- Build naturally on their LAST response
- Stay in the ${phase} phase
- Cover a NEW angle not yet explored
- Reference something specific they just said
- Ask only ONE clear question
- Be concise and direct
${attempt > 0 ? `- Attempt ${attempt + 1}: take a completely different angle from what you'd normally ask` : ""}

Next question:`;
    }, domain);

    if (question) {
      askedTopics.add(extractMainTopic(question));
      return question;
    }
  } catch (error) {
    console.error("generateInterviewQuestion error:", error);
  }

  if (!conversationHistory) {
    return `Hi! 👋 Really glad to have you here today. I'd love to know — what first pulled you into ${domain}, and what's kept you excited about it?`;
  }
  return generateDynamicFallbackQuestion(domain);
};

export const generateFollowUpQuestion = async (domain, resumeText, conversationHistory) => {
  try {
    const phase = getPhase(conversationHistory);

    const question = await generateWithRetry((attempt) => `You are an AI interviewer for a ${domain} role.

Resume: ${resumeText}

Conversation: ${conversationHistory}

Phase: ${phase} — ${phasePrompts[phase]}
Topics already covered (DO NOT repeat): ${Array.from(askedTopics).join(", ") || "none yet"}

Write a follow-up response in this exact format:
[One sentence acknowledging their answer]. [One follow-up question exploring the "why" or "how" behind what they said]

Rules:
- The acknowledgement must feel genuine, not generic ("Great answer!" is NOT allowed)
- The question must dig deeper into something specific they mentioned
- Stay in the ${phase} phase
- Cover a new angle
${attempt > 0 ? `- Attempt ${attempt + 1}: use a completely different angle` : ""}

Response:`, domain);

    if (question) {
      askedTopics.add(extractMainTopic(question));
      return question;
    }
  } catch (error) {
    console.error("generateFollowUpQuestion error:", error);
  }
  return generateDynamicFallbackQuestion(domain);
};

export const generateTechnicalQuestion = async (domain, resumeText, conversationHistory) => {
  try {
    const phase = getPhase(conversationHistory);

    const question = await generateWithRetry((attempt) => `You are a senior technical interviewer for a ${domain} position.

Resume: ${resumeText}

Conversation: ${conversationHistory}

Phase: ${phase} — ${phasePrompts[phase]}
Topics already covered (DO NOT repeat): ${Array.from(askedTopics).join(", ") || "none yet"}

Write a technical follow-up in this exact format:
[One sentence of genuine appreciation referencing what they said]. [One technical question that tests deep understanding, not surface knowledge]

Rules:
- Root the question in their specific background from the resume
- Present a scenario or edge case they may not have considered
- Avoid any topic already listed above
- Ask only ONE focused question
${attempt > 0 ? `- Attempt ${attempt + 1}: approach from a completely different technical angle` : ""}

Response:`, domain);

    if (question) {
      askedTopics.add(extractMainTopic(question));
      return question;
    }
  } catch (error) {
    console.error("generateTechnicalQuestion error:", error);
  }
  return generateDynamicFallbackQuestion(domain);
};

export const generateScores = async (conversationHistory, domain) => {
  try {
    const prompt = `You are an expert interview evaluator for ${domain} positions.

Interview conversation:
${conversationHistory}

Score the candidate on three criteria (0-100 each):
1. technicalSkills - depth of ${domain} knowledge, accuracy, correct terminology
2. softSkills - communication clarity, confidence, structure, professionalism
3. problemSolving - analytical thinking, creativity, approach to challenges

For each category pick ONE short quote (under 20 words) from the candidate's answers that best shows their ability.

Respond ONLY with this JSON and nothing else - no markdown, no explanation:
{
  "technicalSkills": 75,
  "softSkills": 80,
  "problemSolving": 70,
  "technicalQuote": "quote from candidate",
  "softSkillsQuote": "quote from candidate",
  "problemSolvingQuote": "quote from candidate"
}`;

    const text = await callCohere(prompt, { maxTokens: 350, temperature: 0.2 });
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
    throw new Error("No valid JSON in Cohere response");
  } catch (error) {
    console.error("generateScores error:", error);
    return {
      technicalSkills: 70,
      softSkills: 70,
      problemSolving: 70,
      technicalQuote: null,
      softSkillsQuote: null,
      problemSolvingQuote: null,
    };
  }
};