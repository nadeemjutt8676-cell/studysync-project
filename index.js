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

// Fast Model Helper (Primary + Backup Models + Optional Cache + 25s Timeout)
async function askGemini(contents, config = {}, options = {}) {
  const useCache = options.useCache !== false;
  const cacheKey = JSON.stringify(contents);
  if (useCache && responseCache.has(cacheKey)) return { text: responseCache.get(cacheKey) };

  for (const model of ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash-lite']) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      const res = await ai.models.generateContent({
        model,
        contents,
        config: { ...config, abortSignal: controller.signal }
      });
      clearTimeout(timer);
      if (res && res.text) {
        if (useCache) responseCache.set(cacheKey, res.text);
        return res;
      }
    } catch (err) {
      console.log(`${model} busy/skip:`, err.message);
    }
  }
  return null;
}

// 1. Generate Study Workspace (Supports Text, PDF & Uploaded Notes Photo)
app.post('/api/generate', async (req, res) => {
  const { text, mode, imageBase64, imageMime, seenQuestions, attemptId } = req.body;
  const promptText = `Analyze the user's input (and attached image if provided) in Mode: ${mode || 'University Exam'}.
  Follow exact instructions (if user asks for N slides/sections, create N items in "sections"; otherwise create 7 comprehensive sections).
  Return ONLY valid JSON (no markdown, no backticks):
  {
    "topicTitle": "Clean, spelling-corrected Topic Title",
    "sections": [
      {
        "title": "Slide Title",
        "points": ["Concise presentation bullet 1", "Concise presentation bullet 2", "Concise presentation bullet 3"],
        "diagram": "Clean ASCII block diagram, flow chart, or datapath box diagram (MUST include a diagram for at least 60% of slides—never leave all empty!)",
        "speakerNote": "1-sentence presenter tip to explain this slide to a professor"
      }
    ],
    "flashcards": [
      {
        "type": "SHORT",
        "question": "Q",
        "answer": "Concise 1-2 line answer",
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
  - For technical topics (like Datapath, OSI, Deadlocks, Circuits), draw clear ASCII box/arrow diagrams using [+], [-], [|], [--->].
  - "flashcards": 15 with "type": "SHORT" and 3 with "type": "LONG" (total 18).
  - For EVERY "LONG" flashcard (university 5-10 mark distinction-level exam answer):
    1. Keep "answer" as a crisp 2-line formal Introduction.
    2. Fill "headings" with 2 to 3 structured exam subheadings: [{ "heading": "Subheading Title", "bullets": ["**Keyword:** Detailed explanation 1", "**Keyword:** Detailed explanation 2"] }] — ALWAYS start every bullet with a **bold keyword**.
    3. Fill "exampleTrace" with a concrete worked numerical example, instruction trace, or real-world execution step (e.g., tracing an instruction through cycles).
    4. If the question asks to compare/differentiate, fill "table": { "headers": ["Feature", "Concept A", "Concept B"], "rows": [["Metric 1", "...", "..."], ["Metric 2", "...", "..."]] } (otherwise null).
    5. MUST include a clean ASCII block/flow diagram in "diagram" (never leave empty for technical topics).
    6. Fill "keyTakeaway" with the core mathematical formula, time/space complexity, or 1-line exam conclusion rule.
  - "quiz": 15 MCQs where "correct" matches one of "options".
  User Input: ${text || 'Extract all concepts from the uploaded notes/whiteboard image.'}
  Generation Variation ID: ${attemptId || Date.now()} (Produce fresh angles, examples, and phrasings if regenerating).
  DO NOT repeat any of these previously asked flashcard/quiz questions: ${seenQuestions || 'None'}.`;

  const contents = imageBase64
    ? [promptText, { inlineData: { data: imageBase64, mimeType: imageMime || 'image/jpeg' } }]
    : promptText;

  try {
    const response = await askGemini(contents, {
      temperature: 0.85,
      maxOutputTokens: 8192,
      responseMimeType: "application/json"
    }, { useCache: false });

    if (response && response.text) {
      const clean = response.text.replace(/```json|```/g, '').trim();
      const data = JSON.parse(clean);
      data.topicTitle = data.topicTitle || (text || "Uploaded Image Notes").split('\n')[0].slice(0, 50);
      data.mindmap = (data.sections || []).slice(0, 6).map(s => s.title.replace(/^\d+\.\s*/, ''));
      return res.json(data);
    }
  } catch (err) {
    console.error("Fallback triggered:", err.message);
  }

  const title = (text || "Uploaded Notes").split('\n')[0].slice(0, 45);
  res.json({
    topicTitle: title,
    mindmap: ["Core Architecture", "Key Components", "Working Flow", "Exam Advantages", "Applications"],
    sections: [
      { title: `1. Core Concept: ${title}`, points: [`Fundamental principles and workflow of ${title}.`, `Structured breakdown for university exam preparation.`], diagram: `[ Input ] ---> [ ${title} ] ---> [ Output ]` }
    ],
    flashcards: [
      { type: "SHORT", question: `Define ${title}.`, answer: `A structured academic framework governing ${title}.` }
    ],
    quiz: [
      { question: `What is the key focus of ${title}?`, options: ["Structured execution & efficiency", "Random processing", "Ignoring control flow", "None"], correct: "Structured execution & efficiency" }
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

  const response = await askGemini(prompt, { temperature: 0.6, responseMimeType: "application/json" });
  if (response && response.text) {
    const clean = response.text.replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  }
  res.status(503).json({ error: "Google AI servers busy right now, please click again in 5 seconds." });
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

  const response = await askGemini(prompt, { temperature: 0.7, responseMimeType: "application/json" });
  if (response && response.text) {
    const clean = response.text.replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  }
  res.status(503).json({ error: "Viva server busy, click again in 3 seconds." });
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

  const response = await askGemini(prompt, { temperature: 0.65, responseMimeType: "application/json" }, { useCache: false });
  if (response && response.text) {
    const clean = response.text.replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  }
  res.status(503).json({ error: "Servers busy, please click again in 3 seconds." });
});

// 6. 1-Click Deep University Assignment Generator (Multiple Context-Aware Diagrams)
app.post('/api/assignment', async (req, res) => {
  const { title, course, studentInfo, rollNo, teacherName } = req.body;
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
    "tableOfContents": [
      "1. Introduction & Background",
      "2. Theoretical Foundation & Core Architecture",
      "3. Step-by-Step Operational Workflow & Internal Components",
      "4. Practical Worked Example, Local Context & Case Study",
      "5. Comparative Technical Analysis",
      "6. Critical Analysis, Limitations & Future Scope",
      "7. Conclusion & References"
    ],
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
  - Include 2 to 3 diagrams in "diagrams" ONLY where a visual diagram genuinely clarifies the section ("attachToHeading" should match a coreSection heading or be "General"). Do NOT attach diagrams to every single paragraph blindly.
  - Keep each stage node concise (2-4 words) so the visual diagram renders cleanly without text clipping.
  - Avoid Wikipedia; cite credible textbooks, peer-reviewed papers, or official technical documentation.
  - Keep bullets crisp and scannable with **bold lead-ins**.`;

  const response = await askGemini(prompt, {
    temperature: 0.6,
    maxOutputTokens: 8192,
    responseMimeType: "application/json"
  });
  if (response && response.text) {
    const clean = response.text.replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  }
  res.status(503).json({ error: "Servers busy, please click again in 3 seconds." });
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

  const response = await askGemini(prompt, {
    temperature: 0.9,
    responseMimeType: "application/json"
  }, { useCache: false });
  if (response && response.text) {
    const clean = response.text.replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  }
  res.status(503).json({ error: "Servers busy, please click Retake again in 3 seconds." });
});

app.listen(5000, () => console.log("App running at: http://localhost:5000"));
// contributor update