const express = require('express');
const cors = require('cors');
require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.static('public'));

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const responseCache = new Map();

// Fast Model Helper (Primary + Backup Models + Optional Cache + Timeout)
const MODELS = (process.env.GEMINI_MODELS ||
  'gemini-3.8-flash-lite,gemini-3.5-flash-lite,gemini-2.5-flash')
  .split(',').map(s => s.trim()).filter(Boolean);

// Startup par print karta hai ke aapki key ke liye kaunse models available hain
(async () => {
  try {
    const names = [];
    for await (const m of await ai.models.list()) {
      if (/gemini/i.test(m.name)) names.push(m.name.replace('models/', ''));
    }
    console.log('AVAILABLE MODELS:\n' + names.join('\n'));
  } catch (e) { console.log('Model list error:', e.message); }
})();

const CACHE_MAX = 50;
let lastAiError = '';

async function askGemini(contents, config = {}, options = {}) {
  const useCache = options.useCache !== false;
  const cacheKey = useCache ? JSON.stringify(contents) : null;
  if (useCache && responseCache.has(cacheKey)) return { text: responseCache.get(cacheKey) };

  const errors = [];

  for (const model of MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 60000);
    try {
      const thinking = model.startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {};
      const cfg = { ...thinking, ...config, abortSignal: controller.signal };

      const res = await ai.models.generateContent({ model, contents, config: cfg });
      if (res && res.text) {
        if (useCache) {
          if (responseCache.size >= CACHE_MAX) responseCache.delete(responseCache.keys().next().value);
          responseCache.set(cacheKey, res.text);
        }
        return res;
      }
      lastAiError = `${model}: empty response`;
      console.log(lastAiError);
    } catch (err) {
      const m = String(err.message).slice(0, 110);
      errors.push(`${model}: ${m}`);
      console.log('AI ERROR →', model, m);
    } finally {
      clearTimeout(timer);
    }
  }

  lastAiError = errors.join('\n');
  return null;
}

function parseJson(text) {
  let raw = String(text || '').replace(/```json|```/g, '').trim();
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a !== -1 && b > a) raw = raw.slice(a, b + 1);
  return JSON.parse(raw);
}

function normalizeQuiz(list) {
  return (Array.isArray(list) ? list : []).map(q => {
    const options = Array.isArray(q.options) ? q.options.map(String) : [];
    if (!q.question || options.length < 2) return null;
    const c = String(q.correct ?? '').trim();
    let correct = options.find(o => o === c) || options.find(o => o.trim().toLowerCase() === c.toLowerCase());
    if (!correct && c.length === 1) {
      const i = 'ABCD'.indexOf(c.toUpperCase());
      if (i >= 0) correct = options[i];
    }
    return correct ? { question: String(q.question), options, correct } : null;
  }).filter(Boolean);
}

function normalizeVisual(v) {
  if (!v || !Array.isArray(v.stages)) return null;
  const stages = v.stages.map(st => ({
    stageTitle: String(st.stageTitle || st.title || '').slice(0, 30),
    nodes: (Array.isArray(st.nodes) ? st.nodes : []).map(n => String(n).slice(0, 40)).filter(Boolean).slice(0, 3)
  })).filter(st => st.nodes.length).slice(0, 3);
  return stages.length >= 2 ? { stages } : null;
}

// Ek hi jagah: AI call + safe parse + 1 retry + 503 fallback
async function jsonRoute(res, prompt, config, busyMsg, transform = x => x, timeoutMs = 120000) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await askGemini(prompt, { responseMimeType: 'application/json', ...config }, { useCache: false, timeoutMs });
    if (!r) break;
    try { return res.json(transform(parseJson(r.text))); }
    catch (e) {
      lastAiError = `JSON parse failed: ${e.message}`;
      console.log('Bad JSON (tail):', String(r.text).slice(-200));
    }
  }
  res.status(503).json({ error: `${busyMsg}\n\nReason: ${lastAiError || 'unknown'}` });
}

// 1. Generate Study Workspace (Supports Text, PDF & Uploaded Notes Photo)
app.post('/api/generate', async (req, res) => {
  const { text, mode, imageBase64, imageMime, seenQuestions, attemptId } = req.body;
  const cleanTopic = (text || "Datapath Architecture").trim();

  const promptText = `Analyze the user's input (and attached image if provided) in Mode: ${mode || 'University Exam'}.
  Provide a thorough, detailed academic study workspace in clear English (with clear technical terms).
  Follow exact instructions (if user asks for N slides/sections, create N items in "sections"; otherwise create 7 comprehensive sections).
  Return ONLY valid JSON (no markdown, no backticks):
  {
    "topicTitle": "Clean, spelling-corrected Topic Title",
    "sections": [
      {
        "title": "Slide Title",
        "points": ["Detailed explanation bullet 1", "Detailed explanation bullet 2", "Detailed explanation bullet 3", "Detailed explanation bullet 4"],
        "visual": {
          "stages": [
            { "stageTitle": "Inputs", "nodes": ["Node A", "Node B"] },
            { "stageTitle": "Processing", "nodes": ["Node C"] },
            { "stageTitle": "Outputs", "nodes": ["Node D", "Node E"] }
          ]
        },
        "speakerNote": "1-2 sentence presenter tip to explain this slide clearly"
      }
    ],
    "flashcards": [
      {
        "type": "SHORT",
        "question": "Clear exam question",
        "answer": "Detailed 2-3 line exam answer",
        "headings": [],
        "exampleTrace": "",
        "table": null,
        "diagram": "",
        "keyTakeaway": ""
      }
    ],
    "quiz": [{ "question": "Q", "options": ["A", "B", "C", "D"], "correct": "A" }]
  }
  Rules:
- Create 7 rich sections unless a specific count is requested.
- "visual": a left-to-right flow diagram with 2 to 3 stages and 1 to 3 nodes per stage. Every label must be 2-4 words. Use it only when the section describes a process, architecture, or data flow; otherwise set "visual" to null.
- Create 15 SHORT flashcards and 3 LONG flashcards (total 18).
- For EVERY "LONG" flashcard:
  1. "answer": crisp 2-line formal introduction.
  2. "headings": 2 to 3 subheadings [{ "heading": "Title", "bullets": ["**Keyword:** Detailed point"] }].
  3. "exampleTrace": concrete step-by-step trace or example.
  4. "table": null or comparison table object.
  5. "diagram": ASCII diagram if helpful.
  6. "keyTakeaway": core rule or formula.
- Create 15 MCQs where "correct" matches one of "options" exactly.
  User Input: ${cleanTopic}
  Generation Variation ID: ${attemptId || Date.now()}
  DO NOT repeat any of these previously asked questions: ${seenQuestions || 'None'}.`;

  const contents = imageBase64
    ? [promptText, { inlineData: { data: imageBase64, mimeType: imageMime || 'image/jpeg' } }]
    : promptText;

  try {
    const response = await askGemini(contents, {
      temperature: 0.7,
      maxOutputTokens: 16384,
      responseMimeType: "application/json"
    }, { useCache: false, timeoutMs: 120000 });

    if (response && response.text) {
      const data = parseJson(response.text);
      if (Array.isArray(data.sections) && data.sections.length > 0) {
        data.sections = data.sections.map(s => ({
          ...s,
          points: Array.isArray(s.points) ? s.points : [],
          visual: normalizeVisual(s.visual)
        }));
        data.topicTitle = data.topicTitle || cleanTopic.slice(0, 60);
        data.mindmap = (data.mindmap && data.mindmap.length)
          ? data.mindmap
          : data.sections.slice(0, 6).map(s => s.title.replace(/^\d+\.\s*/, ''));
        data.flashcards = Array.isArray(data.flashcards) && data.flashcards.length ? data.flashcards : [];
        data.quiz = normalizeQuiz(data.quiz);
        return res.json(data);
      }
    }
  } catch (err) {
    console.error("Generate parse/API error:", err.message);
  }

  // Rich fallback (never 1 thin line)
  const shortTitle = cleanTopic.slice(0, 50);
  res.json({
    topicTitle: shortTitle,
    mindmap: ["Overview & Role", "Datapath Elements", "Control Signals", "Execution Steps", "Single vs Multi-Cycle", "Hazards & Optimization"],
    sections: [
      {
        title: `1. Overview of ${shortTitle}`,
        points: [
          "The datapath is the collection of storage elements (registers, register file, memory) and functional units (ALU, adders) that process data.",
          "Control signals direct how data moves through multiplexers, buses, and functional units during each instruction.",
          "Separating datapath and control unit makes processor design modular and easier to verify."
        ],
        visual: {
          stages: [
            { stageTitle: "Storage Units", nodes: ["PC & Registers", "Memory Block"] },
            { stageTitle: "Execution Core", nodes: ["ALU & Adders", "Control Signals"] },
            { stageTitle: "Result Path", nodes: ["Write-Back Bus", "Status Flags"] }
          ]
        },
        diagram: "[ PC ] ---> [ Instruction Memory ] ---> [ Register File ] ---> [ ALU ] ---> [ Data Memory ]",
        speakerNote: "Start by explaining that the datapath carries the actual data while the control unit tells it what to do."
      },
      {
        title: "2. Key Hardware Components",
        points: [
          "Program Counter (PC) holds the memory address of the next instruction to fetch.",
          "Instruction Register (IR) and Register File store operands and intermediate results.",
          "ALU performs arithmetic and logical operations such as ADD, SUB, AND, OR, and SLT."
        ],
        visual: {
          stages: [
            { stageTitle: "Fetch & Decode", nodes: ["Program Counter", "Instruction Register"] },
            { stageTitle: "Compute Stage", nodes: ["Register File", "ALU Unit"] },
            { stageTitle: "Temp Buffers", nodes: ["ALUOut Register", "Memory Data Reg"] }
          ]
        },
        diagram: "[ Reg A ] --\\\n           [ ALU ] ---> [ ALUOut / Result ]\n[ Reg B ] --/",
        speakerNote: "Highlight why temporary registers are crucial when hardware is shared across cycles."
      },
      {
        title: "3. Instruction Execution Cycle",
        points: [
          "Instruction Fetch (IF) reads the instruction from memory using PC and increments PC.",
          "Instruction Decode (ID) decodes opcode/fields and reads source registers.",
          "Execute (EX), Memory Access (MEM), and Write-Back (WB) complete computation and store results."
        ],
        visual: {
          stages: [
            { stageTitle: "Early Cycles", nodes: ["Instruction Fetch", "Instruction Decode"] },
            { stageTitle: "Core Cycles", nodes: ["Execute ALU", "Memory Access"] },
            { stageTitle: "Final Cycle", nodes: ["Write-Back Result"] }
          ]
        },
        diagram: "[ IF ] ---> [ ID ] ---> [ EX ] ---> [ MEM ] ---> [ WB ]",
        speakerNote: "Walk through an R-type or load instruction step by step."
      }
    ],
    flashcards: [
      { type: "SHORT", question: "What is a Datapath in computer architecture?", answer: "The set of functional units and storage registers that execute instructions and move data inside a CPU." },
      { type: "SHORT", question: "What is the role of the Control Unit alongside the datapath?", answer: "It generates control and multiplexor select signals based on the instruction opcode and status flags." },
      { type: "SHORT", question: "Why are temporary registers used in a multi-cycle datapath?", answer: "They hold intermediate values across clock cycles so functional units like the ALU can be reused." }
    ],
    quiz: [
      {
        question: "Which component holds the address of the next instruction to be fetched?",
        options: ["Program Counter (PC)", "ALU", "Status Register", "Stack Pointer"],
        correct: "Program Counter (PC)"
      },
      {
        question: "Which unit performs arithmetic and logical operations in the datapath?",
        options: ["ALU", "Program Counter", "Instruction Decoder", "Bus Arbiter"],
        correct: "ALU"
      }
    ]
  });
});

// 2. Bilingual AI Doubt Tutor (English + Roman Urdu)
app.post('/api/doubt', async (req, res) => {
  const { topic, question, romanUrdu } = req.body;
  const langRule = romanUrdu
    ? "Explain in clear, friendly Roman Urdu (using English technical terms) in 3 simple sentences."
    : "Answer the Student's Question directly in 3 simple sentences. (Use Background Topic ONLY if the question refers to it, otherwise answer directly on its own).";

  const response = await askGemini(`${langRule}\nStudent's Question: ${question}\nBackground Topic: ${topic}`);
  res.json({ answer: response ? response.text.trim() : `Focus on the core steps of ${topic || question}. (Google server busy — retry in 5s).` });
});

// 3. Executive 1-Page AI Resume Builder
app.post('/api/resume', async (req, res) => {
  const { rawDetails } = req.body;
  const prompt = `Convert the student's rough details into a polished, ATS-friendly 1-page executive resume.
  Return ONLY valid JSON matching this EXACT schema (never leave keys missing or use undefined):
  {
    "fullName": "Full Name",
    "headline": "Professional Title | Degree",
    "contact": "email | phone | city | portfolio/linkedin",
    "summary": "2-3 crisp lines highlighting technical strengths and impact.",
    "skills": ["React.js", "Next.js", "Node.js", "JavaScript (ES6+)", "Tailwind CSS", "MongoDB", "Git & GitHub", "REST APIs"],
    "projects": [
      { "title": "Project Name", "tech": "Tech Stack", "bullets": ["Action-verb bullet 1", "Action-verb bullet 2"] }
    ],
    "education": [
      { "degree": "Degree & CGPA", "institution": "University / College Name", "year": "2022 - 2026" }
    ],
    "experience": [
      { "role": "Job / Internship Title", "org": "Company / Organization Name", "duration": "2025 - Present", "bullets": ["Achievement bullet 1", "Achievement bullet 2"] }
    ]
  }
  Rules:
- Keep "skills" as clean individual skill names without "|" characters.
- Keep bullets concise so the entire resume fits cleanly on 1 A4 page.
  Student Raw Details: ${rawDetails}`;

  return jsonRoute(res, prompt, { temperature: 0.6 }, "Google AI servers busy, 5 seconds baad dobara try karein.");
});

// 4. Live AI Viva Examiner (Start Question & Evaluate Student Answer)
app.post('/api/viva', async (req, res) => {
  const { topic, question, studentAnswer, history } = req.body;
  const isStart = !studentAnswer;
  const prompt = isStart
    ? `You are a strict yet encouraging University External Viva Examiner. Ask 1 sharp, conceptual viva question on: "${topic}".
       Previous questions asked: ${history || 'None'}.
       Return ONLY valid JSON: { "nextQuestion": "Your viva question here" }`
    : `You are a University External Viva Examiner evaluating a student's answer.
       Topic: "${topic}"
       Question Asked: "${question}"
       Student's Answer: "${studentAnswer}"
       Evaluate fairly out of 10, give 1-line constructive feedback, provide the ideal model answer for a viva, and ask a NEW follow-up viva question.
       Return ONLY valid JSON:
       {
         "score": "8.5 / 10",
         "feedback": "Short feedback on what was right or missing",
         "modelAnswer": "Ideal crisp answer a student should speak in front of an examiner",
         "nextQuestion": "Next viva question on the topic"
       }`;

  return jsonRoute(res, prompt, { temperature: 0.7 }, "Viva server busy, 3 seconds baad dobara click karein.");
});

// 5. Smart Concept Comparison Matrix + Visual Architecture Diagrams
app.post('/api/compare', async (req, res) => {
  const { conceptA, conceptB } = req.body;
  const prompt = `Create a thorough university-exam comparison between "${conceptA}" and "${conceptB}", including structured flow diagram data for clear visual architecture sketches (like document/input -> processor/engine -> output targets).
  Return ONLY valid JSON:
  {
    "title": "${conceptA} vs ${conceptB}",
    "rows": [
      { "feature": "Definition / Core Idea", "valA": "...", "valB": "..." },
      { "feature": "Syntax / Structure", "valA": "...", "valB": "..." },
      { "feature": "Architecture / Working", "valA": "...", "valB": "..." },
      { "feature": "Input & Output Formats", "valA": "...", "valB": "..." },
      { "feature": "Performance & Speed", "valA": "...", "valB": "..." },
      { "feature": "Complexity & Current Status", "valA": "...", "valB": "..." },
      { "feature": "Best Use Case", "valA": "...", "valB": "..." }
    ],
    "diagramA": {
      "label": "${conceptA} Architecture Flow",
      "inputs": ["Input 1", "Input 2"],
      "processor": "Core Processor / Engine",
      "outputs": ["Output 1", "Output 2", "Output 3"]
    },
    "diagramB": {
      "label": "${conceptB} Architecture Flow",
      "inputs": ["Input 1", "Input 2"],
      "processor": "Core Processor / Engine",
      "outputs": ["Output 1", "Output 2", "Output 3"]
    },
    "examTip": "Crisp exam memory trick contrasting both concepts clearly"
  }
  Rules:
- Keep every node label in "diagramA" and "diagramB" concise (2-4 words) so boxes and arrows render cleanly without overlapping.`;

  return jsonRoute(res, prompt, { temperature: 0.65 }, "Servers busy, 3 seconds baad dobara click karein.");
});

// 6. 1-Click Deep University Assignment Generator (Multiple Context-Aware Diagrams)
app.post('/api/assignment', async (req, res) => {
  const { title, course, studentInfo, rollNo, teacherName, level } = req.body;
  const levelRule = {
    short:    '3 coreSections (each content 5-6 lines) and 1 diagram.',
    standard: '4 coreSections (each content 7-8 lines) and 2 diagrams.',
    detailed: '6 coreSections (each content 9-10 lines, with a worked example or case study) and 3 diagrams.'
  }[level] || '4 coreSections (each content 7-8 lines) and 2 diagrams.';

  const prompt = `Write an exhaustive, deeply researched, university-grade academic assignment with clear structure, scannable formatting, in-text citations, local/real-world examples, and MULTIPLE context-aware diagrams placed ONLY where genuinely needed across sections (for example: one for core architecture/transformation and another for operational workflow/execution).
  Correct any spelling mistakes and capitalize properly in "assignmentTitle" and "courseName".
  Input Topic: "${title}"
  Input Course: "${course || 'Computer Science'}"
  Return ONLY valid JSON (no markdown, no backticks):
  {
    "assignmentTitle": "Properly Capitalized & Spelling-Corrected Assignment Title",
    "courseName": "Properly Capitalized & Spelling-Corrected Course Name",
    "submittedBy": "${studentInfo || 'University Student'}",
    "rollNo": "${rollNo || ''}",
    "submittedTo": "${teacherName || ''}",
    "abstract": "150-word formal abstract summarizing purpose, method, and findings.",
    "keywords": ["keyword1", "keyword2", "keyword3", "keyword4"],
    "objectives": ["Objective 1", "Objective 2", "Objective 3"],
    "introduction": "Detailed 6-7 line formal academic introduction covering historical background, why the topic matters, problem statement, scope, and in-text citations like (Author, Year) or [1].",
    "coreSections": [
      {
        "heading": "Theoretical Foundation & Core Architecture",
        "content": "Deep, multi-paragraph technical explanation (at least 7-8 lines) explaining what the concept is, how it works internally, its logical/mathematical foundations, and structural design, including in-text citations like (Author, Year).",
        "bullets": ["**Keyword 1:** Detailed technical point with explanation", "**Keyword 2:** Detailed technical point with explanation", "**Keyword 3:** Detailed technical point with explanation", "**Keyword 4:** Detailed technical point with explanation"]
      },
      {
        "heading": "Step-by-Step Operational Workflow & Internal Components",
        "content": "Comprehensive 7-8 line breakdown of every internal component, control signal, state transition, or algorithmic stage with in-text citations [2].",
        "bullets": ["**Stage 1:** Deep role and working", "**Stage 2:** Deep role and working", "**Stage 3:** Deep role and working", "**Stage 4:** Deep role and working"]
      },
      {
        "heading": "Practical Worked Example, Local Context & Case Study",
        "content": "Concrete real-world and local context (such as Pakistani universities, fintech, telecom, healthcare, or industry workflows where relevant) plus a step-by-step execution trace or worked example.",
        "bullets": ["**Local Context:** Real-world relevance in Pakistan / industry", "**Step 1:** Execution or worked trace step", "**Step 2:** Intermediate state or calculation", "**Outcome:** Verified final result"]
      }
    ],
    "diagrams": [
      {
        "attachToHeading": "Theoretical Foundation & Core Architecture",
        "title": "System Architecture & Transformation Flow",
        "imageSearchQuery": "${title} architecture diagram flowchart",
        "stages": [
          { "stageTitle": "Inputs / Sources", "nodes": ["Input 1", "Input 2"] },
          { "stageTitle": "Core Engine", "nodes": ["Parser / Processor", "Transformation Rules"] },
          { "stageTitle": "Outputs / Targets", "nodes": ["Output 1", "Output 2"] }
        ],
        "caption": "Figure 1: Core architectural components and transformation flow."
      },
      {
        "attachToHeading": "Step-by-Step Operational Workflow & Internal Components",
        "title": "Operational Execution & Control Sequence",
        "imageSearchQuery": "${title} workflow process diagram",
        "stages": [
          { "stageTitle": "Request & Init", "nodes": ["Client / Trigger", "Validation"] },
          { "stageTitle": "Execution Cycle", "nodes": ["Step Processing", "State / Data Sync"] },
          { "stageTitle": "Response & Log", "nodes": ["Result Delivery", "Audit / Feedback"] }
        ],
        "caption": "Figure 2: End-to-end runtime workflow across stages."
      }
    ],
    "comparisonTable": {
      "caption": "Comparative Technical Analysis",
      "headers": ["Parameter / Metric", "Traditional / Baseline Approach", "Modern / Proposed Approach"],
      "rows": [
        ["Execution Efficiency", "...", "..."],
        ["Resource / Hardware Cost", "...", "..."],
        ["Design Complexity", "...", "..."],
        ["Scalability & Performance", "...", "..."]
      ]
    },
    "criticalAnalysis": {
      "overview": "Balanced 5-6 line critical evaluation covering pros, cons, practical limitations, and edge cases with in-text citations.",
      "strengths": ["**Strength 1:** Key advantage", "**Strength 2:** Key advantage"],
      "limitations": ["**Limitation 1:** Key constraint or bottleneck", "**Limitation 2:** Key constraint or bottleneck"],
      "futureScope": ["**Future Scope 1:** Practical recommendation or emerging direction", "**Future Scope 2:** Practical recommendation or emerging direction"]
    },
    "conclusion": "5-6 line formal academic conclusion summarizing key findings, technical significance, and core takeaway without introducing brand-new claims.",
    "references": [
      "[1] Standard Textbook Reference 1 (Author, Year, Book Title, Edition, Publisher)",
      "[2] Standard Textbook Reference 2 (Author, Year, Book Title, Edition, Publisher)",
      "[3] Peer-Reviewed IEEE / ACM Paper or Official Documentation Reference (Author/Org, Year, Title)"
    ]
  }
  Rules:
- Size: ${levelRule}
- "attachToHeading" MUST be copied exactly from one of your coreSections "heading" values.
- References: cite ONLY well-known textbooks or official documentation you are highly confident exist. NEVER invent DOIs, URLs, page numbers, or paper titles. If unsure, write "Official documentation of <topic>".
- Include 2 to 3 diagrams in "diagrams" ONLY where a visual diagram genuinely clarifies the section ("attachToHeading" should match a coreSection heading or be "General"). Do NOT attach diagrams to every single paragraph blindly.
- Keep each stage node concise (2-4 words) so the visual diagram renders cleanly without text clipping.
- Avoid Wikipedia; keep bullets crisp and scannable with **bold lead-ins**.`;

  return jsonRoute(
    res,
    prompt,
    { temperature: 0.6, maxOutputTokens: 16384 },
    "Servers busy, 3 seconds baad dobara click karein.",
    d => ({
      ...d,
      coreSections: Array.isArray(d.coreSections) ? d.coreSections.filter(s => s && s.heading && s.content) : [],
      diagrams: Array.isArray(d.diagrams) ? d.diagrams : [],
      references: Array.isArray(d.references) ? d.references : []
    })
  );
});

// 7. Generate Fresh Quiz Questions for Retake Assessment
app.post('/api/quiz', async (req, res) => {
  const { topic, previousQuestions } = req.body;
  const prompt = `Generate 15 brand-new, university-exam level MCQs on: "${topic}".
  Avoid repeating these previous questions: ${previousQuestions || 'None'}.
  Return ONLY valid JSON:
  {
    "quiz": [
      { "question": "New conceptual question", "options": ["Option A", "Option B", "Option C", "Option D"], "correct": "Option A" }
    ]
  }
  Rule: "correct" MUST match one of "options" exactly.`;

  return jsonRoute(
    res,
    prompt,
    { temperature: 0.9 },
    "Servers busy, dobara Retake dabayein.",
    d => ({ quiz: normalizeQuiz(d.quiz) })
  );
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`App running at: http://localhost:${PORT}`));