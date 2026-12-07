pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const SAMPLE_TEXT = `Multi-Cycle Datapath breaks instruction execution into 5 steps (IF, ID, EX, MEM, WB), where each step takes 1 clock cycle. Functional units like the ALU and Memory are shared across cycles using temporary registers (IR, MDR, A, B, ALUOut), and a Finite State Machine (FSM) controls the signals.`;
const notesInput = document.getElementById('notesInput');
const statusMsg = document.getElementById('statusMsg');
const resultsSection = document.getElementById('resultsSection');

let currentData = null, uploadedPdfFile = null, uploadedImage = null, resumePhotoDataUrl = '';
let quizData = [], score = 0, answeredCount = 0, seconds = 300, timerStarted = false;
let starredSet = new Set(), showOnlyStarred = false, chartInstance = null;
let currentVivaQuestion = '', vivaHistory = [];

function formatInlineBold(txt) {
  return String(txt || '').replace(/\*\*(.*?)\*\*/g, '<b>$1</b>');
}

function getSeenQuestionsKey(topicStr) {
  const cleanKey = String(topicStr || 'default').trim().toLowerCase().slice(0, 60);
  return `studysync_seen_q_${cleanKey}`;
}

function getSeenQuestions(topicStr) {
  try {
    return JSON.parse(localStorage.getItem(getSeenQuestionsKey(topicStr)) || '[]');
  } catch {
    return [];
  }
}

function saveSeenQuestions(topicStr, dataObj) {
  if (!dataObj) return;
  const existing = getSeenQuestions(topicStr);
  const flashQs = (dataObj.flashcards || []).map(c => c.question).filter(Boolean);
  const quizQs = (dataObj.quiz || []).map(q => q.question).filter(Boolean);
  const merged = [...new Set([...existing, ...flashQs, ...quizQs])].slice(-80);
  localStorage.setItem(getSeenQuestionsKey(topicStr), JSON.stringify(merged));
}

function showStatus(msg) {
  statusMsg.textContent = msg;
  statusMsg.classList.remove('hidden');
}

// Theme Switch & Voice Reader
document.getElementById('themeBtn').onclick = () => document.body.classList.toggle('light');
let activeListenBtn = null;

function speakText(text, btn = null) {
  if (btn && activeListenBtn === btn && speechSynthesis.speaking) {
    speechSynthesis.cancel();
    btn.textContent = '🔊 Listen';
    activeListenBtn = null;
    return;
  }

  speechSynthesis.cancel();
  if (activeListenBtn) activeListenBtn.textContent = '🔊 Listen';

  const utter = new SpeechSynthesisUtterance(text);
  if (btn) {
    btn.textContent = '⏹️ Stop';
    activeListenBtn = btn;
    utter.onend = utter.onerror = () => {
      btn.textContent = '🔊 Listen';
      if (activeListenBtn === btn) activeListenBtn = null;
    };
  }
  speechSynthesis.speak(utter);
}

// Sample & Quick Topic Chips
document.getElementById('sampleBtn').onclick = () => {
  notesInput.value = SAMPLE_TEXT;
  localStorage.setItem('studysync_notes', SAMPLE_TEXT);
  showStatus("✨ Sample notes loaded!");
};

document.querySelectorAll('.topic-chip').forEach(chip => {
  chip.onclick = () => {
    notesInput.value = chip.dataset.topic;
    localStorage.setItem('studysync_notes', notesInput.value);
    showStatus(`✨ Topic selected: ${chip.textContent}`);
  };
});

// Auto-Load Saved Data
window.addEventListener('DOMContentLoaded', () => {
  if (localStorage.getItem('studysync_notes')) notesInput.value = localStorage.getItem('studysync_notes');
  const savedKit = localStorage.getItem('studysync_kit');
  if (savedKit) {
    currentData = JSON.parse(savedKit);
    renderResults(currentData);
    resultsSection.classList.remove('hidden');
  }
});

notesInput.addEventListener('input', () => localStorage.setItem('studysync_notes', notesInput.value));

document.getElementById('clearBtn').onclick = () => {
  speechSynthesis.cancel();
  localStorage.clear();
  notesInput.value = '';
  uploadedPdfFile = null;
  uploadedImage = null;
  resumePhotoDataUrl = '';
  document.getElementById('photoStatus').textContent = '';
  resultsSection.classList.add('hidden');
  showStatus("🗑️ Workspace reset!");
};

// PDF Upload & Extraction
document.getElementById('pdfInput').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  uploadedPdfFile = file;
  showStatus(`📄 Extracting ${file.name}...`);
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  let text = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    text += content.items.map(item => item.str).join(' ') + '\n';
  }
  notesInput.value = text.trim();
  localStorage.setItem('studysync_notes', notesInput.value);
  showStatus(`✅ PDF extracted (${pdf.numPages} pages)! Ready to Generate or Compress.`);
};

// Notes Photo / Whiteboard Image Upload
document.getElementById('imageInput').onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    uploadedImage = { base64: reader.result.split(',')[1], mime: file.type };
    showStatus(`🖼️ Photo attached: ${file.name} — Click 'Generate AI Study Workspace'!`);
  };
  reader.readAsDataURL(file);
};

// Compress & Download PDF
document.getElementById('compressPdfBtn').onclick = async () => {
  if (!uploadedPdfFile) return alert("Pehle sidebar se 'Upload Lecture PDF' par click karke koi PDF upload karein!");
  showStatus("🗜️ Compressing PDF...");
  const origBytes = await uploadedPdfFile.arrayBuffer();
  const srcDoc = await PDFLib.PDFDocument.load(origBytes);
  const newDoc = await PDFLib.PDFDocument.create();

  const pages = await newDoc.copyPages(srcDoc, srcDoc.getPageIndices());
  pages.forEach(p => newDoc.addPage(p));
  newDoc.setTitle(''); newDoc.setAuthor(''); newDoc.setSubject(''); newDoc.setKeywords([]);

  const compressedBytes = await newDoc.save({ useObjectStreams: true });
  const oldKB = (origBytes.byteLength / 1024).toFixed(1);
  const newKB = (compressedBytes.byteLength / 1024).toFixed(1);
  showStatus(`✅ PDF Compressed: ${oldKB} KB → ${newKB} KB!`);

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([compressedBytes], { type: 'application/pdf' }));
  a.download = `Compressed_${uploadedPdfFile.name}`;
  a.click();
};

// Merge Multiple Lecture PDFs
document.getElementById('mergePdfInput').onchange = async (e) => {
  const files = [...e.target.files];
  if (files.length < 2) return alert("Kam az kam 2 PDF files select karein merge karne ke liye!");
  showStatus(`📚 Merging ${files.length} PDFs...`);
  const mergedPdf = await PDFLib.PDFDocument.create();
  for (const file of files) {
    const doc = await PDFLib.PDFDocument.load(await file.arrayBuffer());
    const copied = await mergedPdf.copyPages(doc, doc.getPageIndices());
    copied.forEach(p => mergedPdf.addPage(p));
  }
  const bytes = await mergedPdf.save();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = 'ScholarPulse_Merged_Lectures.pdf';
  a.click();
  showStatus(`✅ ${files.length} PDFs merged into ScholarPulse_Merged_Lectures.pdf!`);
};

// Voice Mic
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const micBtn = document.getElementById('micBtn');
if (SpeechRecognition) {
  const rec = new SpeechRecognition();
  micBtn.onclick = () => { rec.start(); micBtn.classList.add('recording'); micBtn.textContent = "🎙️ Listening..."; };
  rec.onresult = (e) => { notesInput.value += " " + e.results[0][0].transcript; };
  rec.onend = () => { micBtn.classList.remove('recording'); micBtn.textContent = "🎤 Voice Prompt"; };
}

// Navigation Tabs (All 7 Tabs Supported)
document.querySelectorAll('.nav-tab').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.nav-tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.add('hidden'));
    btn.classList.add('active');
    const tab = btn.dataset.tab;
    document.getElementById(`${tab}Tab`).classList.remove('hidden');

    const standaloneTabs = ['viva', 'compare', 'assignment', 'resume'];
    if (standaloneTabs.includes(tab)) {
      resultsSection.classList.remove('hidden');
      document.getElementById('statsBar').classList.add('hidden');
    } else if (currentData) {
      document.getElementById('statsBar').classList.remove('hidden');
    }

    if (tab === 'quiz' && seconds > 0 && quizData.length > 0 && answeredCount > 0) timerStarted = true;
  };
});

// Generate Study Workspace
document.getElementById('generateBtn').onclick = async () => {
  const text = notesInput.value.trim();
  const mode = document.getElementById('modeSelect').value;
  if (!text && !uploadedImage) return alert("Enter notes, select a Quick Topic, or upload a Photo/PDF first!");

  const btn = document.getElementById('generateBtn');
  btn.disabled = true;
  btn.textContent = "⏳ Building AI Workspace...";

  try {
    const topicBasis = text || (currentData && currentData.topicTitle) || 'uploaded_notes';
    const seenList = [
      ...getSeenQuestions(topicBasis),
      ...((currentData && currentData.flashcards) || []).map(c => c.question),
      ...((currentData && currentData.quiz) || []).map(q => q.question)
    ].filter(Boolean);

    const res = await fetch('/api/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text, mode,
        imageBase64: uploadedImage ? uploadedImage.base64 : null,
        imageMime: uploadedImage ? uploadedImage.mime : null,
        seenQuestions: [...new Set(seenList)].join(' | '),
        attemptId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    currentData = data;
    starredSet.clear();
    saveSeenQuestions(data.topicTitle || topicBasis, data);
    if (text) saveSeenQuestions(text, data);
    localStorage.setItem('studysync_kit', JSON.stringify(data));
    renderResults(data);
    resultsSection.classList.remove('hidden');
    document.getElementById('statsBar').classList.remove('hidden');
    showStatus(`✅ Fresh Workspace Ready (${mode} Mode)!`);
  } catch (err) {
    alert("Error: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "🚀 Generate AI Study Workspace";
  }
};

function renderResults(data) {
  document.getElementById('doubtInput').value = '';
  document.getElementById('doubtAnswer').classList.add('hidden');

  const secs = data.sections || [];
  const cards = data.flashcards || [];
  quizData = data.quiz || [];

  document.getElementById('statsBar').innerHTML = `
    <span class="stat-pill">🗺️ ${(data.mindmap || []).length} Core Nodes</span>
    <span class="stat-pill">📑 ${secs.length} Slide Blueprints</span>
    <span class="stat-pill">🗂️ ${cards.length} Smart Cards</span>
    <span class="stat-pill">🎯 ${quizData.length} Exam MCQs</span>
  `;

  const mmNodes = (data.mindmap || []).map(n => `<div class="mm-node">${n}</div>`).join('');
  document.getElementById('mindmapContainer').innerHTML = `
    <div class="mm-root">${data.topicTitle || "Core Topic"}</div>
    <div class="mm-line"></div>
    <div class="mm-branches">${mmNodes}</div>
  `;

  renderSections(secs);
  renderFlashcards(cards);
  buildQuiz();
}

function renderSections(secs) {
  const list = document.getElementById('summaryList');
  list.innerHTML = '';
  secs.forEach((sec, idx) => {
    const cleanTitle = sec.title.replace(/^(Slide\s*\d+[:.-]?\s*|\d+\.\s*)/i, '');
    const div = document.createElement('div');
    div.className = 'sec-card';
    div.innerHTML = `
      <div class="sec-top">
        <div>
          <span style="background:#1e293b; color:#facc15; border:1px solid #334155; padding:2px 8px; border-radius:6px; font-size:0.72rem; font-weight:800; margin-right:8px;">📑 SLIDE ${String(idx + 1).padStart(2, '0')} / ${secs.length}</span>
          <h4 style="display:inline;">${cleanTitle}</h4>
        </div>
        <div>
          <button class="mini-btn listen-btn">🔊 Listen</button>
          <button class="mini-btn copy-btn">📋 Copy</button>
        </div>
      </div>
      <ul>${sec.points.map(pt => `<li>${formatInlineBold(pt)}</li>`).join('')}</ul>
      ${sec.diagram && sec.diagram.trim() ? `<div class="diag-box"><span>📊 ARCHITECTURE / FLOW DIAGRAM</span><pre>${sec.diagram}</pre></div>` : ''}
      ${sec.speakerNote ? `<p style="margin-top:10px; font-size:0.82rem; color:#94a3b8; border-top:1px dashed #334155; padding-top:7px;">🎤 <b>Presenter Tip:</b> ${sec.speakerNote}</p>` : ''}
    `;
    const listenBtn = div.querySelector('.listen-btn');
    listenBtn.onclick = () => speakText(`${cleanTitle}. ${sec.points.join('. ')}`, listenBtn);
    div.querySelector('.copy-btn').onclick = () => {
      navigator.clipboard.writeText(`Slide ${idx + 1}: ${cleanTitle}\n${sec.points.join('\n')}\n${sec.diagram || ''}`);
      showStatus("📋 Slide copied!");
    };
    list.appendChild(div);
  });
}

document.getElementById('searchNotes').oninput = (e) => {
  if (!currentData) return;
  const q = e.target.value.toLowerCase();
  renderSections(currentData.sections.filter(s => s.title.toLowerCase().includes(q) || s.points.join(' ').toLowerCase().includes(q)));
};

// Flashcards + Star Bookmark + Distinction-Level Long Answer Renderer
function renderFlashcards(cards) {
  const grid = document.getElementById('flashcardsGrid');
  grid.innerHTML = '';
  document.getElementById('starFilterBtn').textContent = showOnlyStarred
    ? `📋 Show All Cards (${cards.length})`
    : `⭐ Show Starred Only (${starredSet.size})`;

  const list = showOnlyStarred ? cards.filter((_, idx) => starredSet.has(idx)) : cards;
  list.forEach((c, i) => {
    const realIdx = cards.indexOf(c);
    let flipped = false;
    const isLong = c.type === 'LONG';
    const div = document.createElement('div');
    div.className = isLong ? 'flashcard long-card' : 'flashcard';

    const buildLongHtml = () => {
      const headingsHtml = (c.headings || []).map(h => `
        <div class="long-sec">
          <h5>📌 ${h.heading}</h5>
          <ul>${(h.bullets || []).map(b => `<li>${formatInlineBold(b)}</li>`).join('')}</ul>
        </div>
      `).join('');

      const traceHtml = (c.exampleTrace && c.exampleTrace.trim()) ? `
        <div class="trace-box">
          <span>🧪 WORKED EXAMPLE / EXECUTION TRACE</span>
          <p>${formatInlineBold(c.exampleTrace)}</p>
        </div>
      ` : '';

      const tableHtml = (c.table && c.table.rows && c.table.rows.length) ? `
        <table class="long-table">
          <thead><tr>${(c.table.headers || []).map(th => `<th>${th}</th>`).join('')}</tr></thead>
          <tbody>${c.table.rows.map(r => `<tr>${r.map(td => `<td>${formatInlineBold(td)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      ` : '';

      const diagHtml = (c.diagram && c.diagram.trim()) ? `
        <div class="diag-box"><span>📊 EXAM BLOCK / FLOW DIAGRAM</span><pre>${c.diagram}</pre></div>
      ` : '';

      const takeawayHtml = (c.keyTakeaway && c.keyTakeaway.trim()) ? `
        <div class="takeaway-box">🎯 <b>Key Formula / Exam Takeaway:</b> ${formatInlineBold(c.keyTakeaway)}</div>
      ` : '';

      return `
        <div class="long-answer-wrap">
          <p class="long-intro">${formatInlineBold(c.answer)}</p>
          ${headingsHtml}
          ${traceHtml}
          ${tableHtml}
          ${diagHtml}
          ${takeawayHtml}
        </div>
      `;
    };

    const draw = () => {
      div.innerHTML = `
        <div class="card-top">
          <span class="card-badge">${flipped ? '✅ DISTINCTION EXAM ANSWER' : (isLong ? '📘 LONG #' + (i + 1) : '⚡ SHORT #' + (i + 1))}</span>
          <div style="display:flex; align-items:center; gap:6px;">
            ${flipped && isLong ? `<button class="mini-btn copy-long-btn">📋 Copy Answer</button>` : ''}
            <button class="star-btn">${starredSet.has(realIdx) ? '⭐' : '☆'}</button>
          </div>
        </div>
        ${flipped ? (isLong ? buildLongHtml() : `<p>${formatInlineBold(c.answer)}</p>`) : `<p>${c.question}</p>`}
      `;

      const copyBtn = div.querySelector('.copy-long-btn');
      if (copyBtn) {
        copyBtn.onclick = (ev) => {
          ev.stopPropagation();
          const plainSections = (c.headings || []).map(h => `${h.heading}:\n${(h.bullets || []).map(b => `- ${b.replace(/\*\*/g, '')}`).join('\n')}`).join('\n\n');
          const fullText = `Q: ${c.question}\n\n${c.answer}\n\n${plainSections}${c.exampleTrace ? `\n\nExample / Trace:\n${c.exampleTrace}` : ''}${c.diagram ? `\n\nDiagram:\n${c.diagram}` : ''}${c.keyTakeaway ? `\n\nKey Takeaway: ${c.keyTakeaway}` : ''}`;
          navigator.clipboard.writeText(fullText);
          copyBtn.textContent = '✅ Copied!';
          setTimeout(() => (copyBtn.textContent = '📋 Copy Answer'), 1500);
        };
      }

      div.querySelector('.star-btn').onclick = (ev) => {
        ev.stopPropagation();
        starredSet.has(realIdx) ? starredSet.delete(realIdx) : starredSet.add(realIdx);
        renderFlashcards(currentData.flashcards);
      };
    };
    draw();
    div.onclick = () => { flipped = !flipped; div.classList.toggle('flipped', flipped); draw(); };
    grid.appendChild(div);
  });
}

document.getElementById('searchCards').oninput = (e) => {
  if (!currentData) return;
  const q = e.target.value.toLowerCase();
  renderFlashcards(currentData.flashcards.filter(c => c.question.toLowerCase().includes(q) || c.answer.toLowerCase().includes(q)));
};

document.getElementById('starFilterBtn').onclick = () => {
  if (!currentData) return;
  showOnlyStarred = !showOnlyStarred;
  renderFlashcards(currentData.flashcards);
};

// Quiz + Chart.js Analytics + Fresh Retake + Timer
function buildQuiz(autoStartTimer = false) {
  score = 0; answeredCount = 0; seconds = 300; timerStarted = autoStartTimer;
  document.getElementById('timerText').textContent = '⏱️ 05:00';
  document.getElementById('quizProgress').style.width = '0%';
  document.getElementById('analyticsPanel').classList.add('hidden');
  document.getElementById('scoreBadge').textContent = `Score: 0 / ${quizData.length}`;

  const quizBox = document.getElementById('quizContainer');
  quizBox.innerHTML = '';
  quizData.forEach((q, idx) => {
    const item = document.createElement('div');
    item.className = 'quiz-item';
    item.innerHTML = `<p class="quiz-question">${idx + 1}. ${q.question}</p>`;
    const opts = document.createElement('div');
    opts.className = 'options-grid';
    let done = false;

    q.options.forEach(opt => {
      const b = document.createElement('button');
      b.className = 'option-btn';
      b.textContent = opt;
      b.onclick = () => {
        if (done || seconds <= 0) return;
        if (!timerStarted) timerStarted = true;
        done = true; answeredCount++;
        document.getElementById('quizProgress').style.width = `${(answeredCount / quizData.length) * 100}%`;

        if (opt === q.correct) { b.classList.add('correct'); score++; }
        else {
          b.classList.add('wrong');
          [...opts.children].forEach(x => { if (x.textContent === q.correct) x.classList.add('correct'); });
        }
        document.getElementById('scoreBadge').textContent = `Score: ${score} / ${quizData.length}`;
        if (answeredCount >= quizData.length) showFinalResult();
      };
      opts.appendChild(b);
    });
    item.appendChild(opts);
    quizBox.appendChild(item);
  });
}

async function retakeQuiz() {
  const btn = document.getElementById('retakeQuizBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Generating New Questions...'; }

  const topic = (currentData && currentData.topicTitle) || notesInput.value.trim() || 'Computer Science';
  const prev = [...new Set([
    ...getSeenQuestions(topic),
    ...quizData.map(q => q.question)
  ])].join(' | ');

  try {
    const res = await fetch('/api/quiz', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, previousQuestions: prev })
    });
    const data = await res.json();
    if (res.ok && data.quiz && data.quiz.length) {
      quizData = data.quiz;
      if (currentData) {
        currentData.quiz = quizData;
        saveSeenQuestions(topic, { quiz: quizData });
        localStorage.setItem('studysync_kit', JSON.stringify(currentData));
      }
    }
  } catch (err) {
    console.log('Quiz refresh fallback:', err.message);
  }

  quizData = quizData
    .map(q => ({ ...q, options: [...q.options].sort(() => Math.random() - 0.5) }))
    .sort(() => Math.random() - 0.5);

  buildQuiz(true);
}

setInterval(() => {
  if (timerStarted && seconds > 0) {
    seconds--;
    const t = `0${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    document.getElementById('timerText').textContent = `⏱️ ${t}`;
    if (seconds === 0) showFinalResult();
  }
}, 1000);

function showFinalResult() {
  timerStarted = false;
  const name = document.getElementById('studentName').value.trim() || "Student";
  const wrong = quizData.length - score;
  const pct = Math.round((score / quizData.length) * 100);
  const grade = pct >= 80 ? "🌟 Exam Ready (Distinction)" : pct >= 50 ? "👍 Good (Review Weak Points)" : "📚 Needs Revision";

  document.getElementById('analyticsPanel').classList.remove('hidden');
  document.getElementById('analyticsSummary').innerHTML = `
    <h3>🏆 ${name}'s Performance Analytics</h3>
    <p style="margin-top:6px;">Score: <b>${score}/${quizData.length} (${pct}%)</b> — ${grade}</p>
    <button id="retakeQuizBtn" class="retry-btn" onclick="retakeQuiz()">🔄 Retake Assessment (New MCQs)</button>
  `;

  if (chartInstance) chartInstance.destroy();
  chartInstance = new Chart(document.getElementById('resultChart'), {
    type: 'doughnut',
    data: {
      labels: ['Correct', 'Wrong'],
      datasets: [{ data: [score, wrong], backgroundColor: ['#22c55e', '#ef4444'], borderWidth: 0 }]
    },
    options: { plugins: { legend: { labels: { color: '#94a3b8' } } } }
  });
}

// Bilingual AI Tutor
document.getElementById('askDoubtBtn').onclick = async () => {
  const question = document.getElementById('doubtInput').value.trim();
  const romanUrdu = document.getElementById('romanUrduToggle').checked;
  if (!question) return;
  const ans = document.getElementById('doubtAnswer');
  ans.textContent = "⏳ AI Tutor is thinking...";
  ans.classList.remove('hidden');
  const res = await fetch('/api/doubt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: notesInput.value, question, romanUrdu })
  });
  const data = await res.json();
  ans.textContent = "💡 " + (data.answer || data.error);
};

// --- LIVE AI VIVA EXAMINER ---
document.getElementById('startVivaBtn').onclick = async () => {
  const topic = notesInput.value.trim() || "Computer Science Fundamentals";
  const btn = document.getElementById('startVivaBtn');
  btn.textContent = "⏳ Asking...";
  const res = await fetch('/api/viva', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, history: vivaHistory.join(' | ') })
  });
  const data = await res.json();
  btn.textContent = "▶️ Next Question";
  if (data.error) return alert(data.error);

  currentVivaQuestion = data.nextQuestion;
  vivaHistory.push(currentVivaQuestion);
  document.getElementById('vivaQuestionText').textContent = `👨‍🏫 Examiner: ${currentVivaQuestion}`;
  document.getElementById('vivaAnswerInput').value = '';
  document.getElementById('vivaQuestionBox').classList.remove('hidden');
  document.getElementById('vivaFeedbackBox').classList.add('hidden');
  speakText(currentVivaQuestion);
};

if (SpeechRecognition) {
  const vivaRec = new SpeechRecognition();
  document.getElementById('vivaMicBtn').onclick = () => vivaRec.start();
  vivaRec.onresult = (e) => { document.getElementById('vivaAnswerInput').value = e.results[0][0].transcript; };
}

document.getElementById('submitVivaBtn').onclick = async () => {
  const studentAnswer = document.getElementById('vivaAnswerInput').value.trim();
  if (!studentAnswer) return alert("Write or speak your answer first!");
  const topic = notesInput.value.trim() || "Computer Science Fundamentals";
  const fb = document.getElementById('vivaFeedbackBox');
  fb.innerHTML = "⏳ Examiner is grading your answer...";
  fb.classList.remove('hidden');

  const res = await fetch('/api/viva', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, question: currentVivaQuestion, studentAnswer })
  });
  const data = await res.json();
  if (data.error) return (fb.textContent = data.error);

  fb.innerHTML = `
    <h4 style="color:#facc15;">🏆 Viva Marks: ${data.score}</h4>
    <p style="margin:6px 0;"><b>Feedback:</b> ${data.feedback}</p>
    <p style="color:#22c55e;"><b>✅ Ideal Viva Answer:</b> ${data.modelAnswer}</p>
  `;
  if (data.nextQuestion) {
    currentVivaQuestion = data.nextQuestion;
    vivaHistory.push(currentVivaQuestion);
    document.getElementById('vivaQuestionText').textContent = `👨‍🏫 Next Question: ${currentVivaQuestion}`;
    document.getElementById('vivaAnswerInput').value = '';
  }
};

// --- VISUAL ARCHITECTURE DIAGRAM BUILDER (SVG FLOW SKETCH) ---
function buildArchitectureSvg(diagramObj, accentColor = '#38bdf8') {
  if (!diagramObj) return '';
  const inputs = (diagramObj.inputs && diagramObj.inputs.length) ? diagramObj.inputs.slice(0, 3) : ['Input Source'];
  const processor = diagramObj.processor || 'Processor';
  const outputs = (diagramObj.outputs && diagramObj.outputs.length) ? diagramObj.outputs.slice(0, 4) : ['Output'];

  const height = Math.max(220, Math.max(inputs.length, outputs.length) * 62 + 30);
  const midY = Math.round(height / 2);

  const escapeXml = (str) => String(str || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');

  const inSpacing = height / (inputs.length + 1);
  const inBoxes = inputs.map((inp, idx) => {
    const y = Math.round(inSpacing * (idx + 1)) - 18;
    const centerY = y + 18;
    return `
      <rect x="16" y="${y}" width="150" height="36" rx="7" fill="#0f172a" stroke="#94a3b8" stroke-width="1.5" />
      <text x="91" y="${y + 22}" text-anchor="middle" fill="#f8fafc" font-size="11.5" font-weight="600">${escapeXml(inp)}</text>
      <line x1="166" y1="${centerY}" x2="255" y2="${midY}" stroke="${accentColor}" stroke-width="1.8" marker-end="url(#arrowHead)" />
    `;
  }).join('');

  const procY = midY - 26;
  const procBox = `
    <rect x="255" y="${procY}" width="170" height="52" rx="9" fill="#132238" stroke="${accentColor}" stroke-width="2" />
    <text x="340" y="${midY + 4}" text-anchor="middle" fill="#ffffff" font-size="12" font-weight="700">${escapeXml(processor)}</text>
  `;

  const outSpacing = height / (outputs.length + 1);
  const outBoxes = outputs.map((out, idx) => {
    const y = Math.round(outSpacing * (idx + 1)) - 18;
    const centerY = y + 18;
    return `
      <line x1="425" y1="${midY}" x2="514" y2="${centerY}" stroke="#22c55e" stroke-width="1.8" marker-end="url(#arrowGreen)" />
      <rect x="514" y="${y}" width="156" height="36" rx="7" fill="#0f172a" stroke="#22c55e" stroke-width="1.5" />
      <text x="592" y="${y + 22}" text-anchor="middle" fill="#86efac" font-size="11.5" font-weight="600">${escapeXml(out)}</text>
    `;
  }).join('');

  return `
    <div class="arch-sketch-card">
      <div class="arch-sketch-title">📐 ${escapeXml(diagramObj.label || 'Architecture Flow')}</div>
      <svg viewBox="0 0 686 ${height}" class="arch-svg" role="img" aria-label="${escapeXml(diagramObj.label || 'Architecture Diagram')}">
        <defs>
          <marker id="arrowHead" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" fill="${accentColor}" />
          </marker>
          <marker id="arrowGreen" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" fill="#22c55e" />
          </marker>
        </defs>
        ${inBoxes}
        ${procBox}
        ${outBoxes}
      </svg>
    </div>
  `;
}

// --- CONTEXT-AWARE MULTI-STAGE SVG DIAGRAM FOR ASSIGNMENTS ---
function buildAssignmentDiagramSvg(spec, fallbackAscii = '', diagIndex = 0) {
  const escapeXml = (str) => String(str || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');

  if (!spec || !Array.isArray(spec.stages) || !spec.stages.length) {
    return fallbackAscii
      ? `<pre style="background:#f8fafc; padding:14px; border:1px solid #cbd5e1; border-radius:6px; font-family:monospace; font-size:0.82rem; color:#0f172a; overflow-x:auto; line-height:1.45;">${escapeXml(fallbackAscii)}</pre>`
      : '';
  }

  const stages = spec.stages.slice(0, 3);
  const maxNodes = Math.max(2, ...stages.map(st => Math.min(4, (st.nodes || []).length || 1)));
  const topHeaderH = 38;
  const rowGap = 54;
  const svgHeight = topHeaderH + maxNodes * rowGap + 24;
  const colWidth = 215;
  const colGap = 48;
  const svgWidth = stages.length * colWidth + (stages.length - 1) * colGap + 24;

  const palettes = [
    [
      { headerBg: '#e2e8f0', headerText: '#0f172a', boxBg: '#ffffff', boxStroke: '#475569', nodeText: '#0f172a', arrow: '#475569' },
      { headerBg: '#0f766e', headerText: '#ffffff', boxBg: '#f0fdfa', boxStroke: '#0f766e', nodeText: '#115e59', arrow: '#0f766e' },
      { headerBg: '#1e3a8a', headerText: '#ffffff', boxBg: '#eff6ff', boxStroke: '#2563eb', nodeText: '#1e3a8a', arrow: '#16a34a' }
    ],
    [
      { headerBg: '#fef3c7', headerText: '#78350f', boxBg: '#fffbeb', boxStroke: '#d97706', nodeText: '#78350f', arrow: '#d97706' },
      { headerBg: '#1d4ed8', headerText: '#ffffff', boxBg: '#eff6ff', boxStroke: '#1d4ed8', nodeText: '#1e3a8a', arrow: '#1d4ed8' },
      { headerBg: '#047857', headerText: '#ffffff', boxBg: '#ecfdf5', boxStroke: '#059669', nodeText: '#065f46', arrow: '#059669' }
    ]
  ];
  const palette = palettes[diagIndex % palettes.length];

  const colPositions = stages.map((_, idx) => 12 + idx * (colWidth + colGap));
  const getNodeCenterY = (nodeCount, nIdx) => {
    const usableH = svgHeight - topHeaderH - 12;
    const step = usableH / (nodeCount + 1);
    return topHeaderH + step * (nIdx + 1);
  };

  let arrowsHtml = '';
  for (let c = 0; c < stages.length - 1; c++) {
    const curNodes = (stages[c].nodes || ['Component']).slice(0, 4);
    const nextNodes = (stages[c + 1].nodes || ['Next Stage']).slice(0, 4);
    const x1 = colPositions[c] + colWidth;
    const x2 = colPositions[c + 1];
    const arrowColor = palette[c + 1]?.arrow || '#0f766e';

    curNodes.forEach((_, iIdx) => {
      const y1 = getNodeCenterY(curNodes.length, iIdx);
      nextNodes.forEach((__, oIdx) => {
        const y2 = getNodeCenterY(nextNodes.length, oIdx);
        arrowsHtml += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${arrowColor}" stroke-width="1.6" stroke-opacity="0.85" marker-end="url(#assignArrow_${diagIndex}_${c})" />`;
      });
    });
  }

  const colsHtml = stages.map((st, idx) => {
    const x = colPositions[idx];
    const theme = palette[idx % palette.length];
    const nodes = (st.nodes || ['Module']).slice(0, 4);

    const nodeBoxes = nodes.map((nodeLabel, nIdx) => {
      const cy = getNodeCenterY(nodes.length, nIdx);
      const boxH = 34;
      const boxY = Math.round(cy - boxH / 2);
      return `
        <rect x="${x + 8}" y="${boxY}" width="${colWidth - 16}" height="${boxH}" rx="6" fill="${theme.boxBg}" stroke="${theme.boxStroke}" stroke-width="1.5" />
        <text x="${x + colWidth / 2}" y="${boxY + 21}" text-anchor="middle" fill="${theme.nodeText}" font-size="11.5" font-weight="600">${escapeXml(nodeLabel)}</text>
      `;
    }).join('');

    return `
      <rect x="${x}" y="8" width="${colWidth}" height="${svgHeight - 16}" rx="8" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2" />
      <rect x="${x}" y="8" width="${colWidth}" height="28" rx="8" fill="${theme.headerBg}" />
      <text x="${x + colWidth / 2}" y="26" text-anchor="middle" fill="${theme.headerText}" font-size="11.5" font-weight="700">${escapeXml(st.stageTitle || `Stage ${idx + 1}`)}</text>
      ${nodeBoxes}
    `;
  }).join('');

  const markersHtml = stages.slice(0, -1).map((_, c) => {
    const color = palette[c + 1]?.arrow || '#0f766e';
    return `
      <marker id="assignArrow_${diagIndex}_${c}" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
        <path d="M0,0 L7,3.5 L0,7 Z" fill="${color}" />
      </marker>
    `;
  }).join('');

  const queryHint = spec.imageSearchQuery
    ? `<div style="margin-top:6px; font-size:0.75rem; color:#64748b;">🔍 Reference Diagram Query: <b>${escapeXml(spec.imageSearchQuery)}</b></div>`
    : '';

  return `
    <div style="margin-top:10px; padding:14px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; page-break-inside:avoid;">
      <div style="font-size:0.88rem; font-weight:700; color:#0f172a; margin-bottom:8px;">${escapeXml(spec.title || 'System Architecture Diagram')}</div>
      <svg viewBox="0 0 ${svgWidth} ${svgHeight}" style="width:100%; height:auto; display:block;" role="img" aria-label="${escapeXml(spec.title || 'Architecture Diagram')}">
        <defs>${markersHtml}</defs>
        ${arrowsHtml}
        ${colsHtml}
      </svg>
      ${spec.caption ? `<div style="margin-top:8px; font-size:0.8rem; color:#475569; font-style:italic;">${escapeXml(spec.caption)}</div>` : ''}
      ${queryHint}
    </div>
  `;
}

// --- CONCEPT COMPARISON MATRIX + VISUAL DIAGRAMS ---
document.getElementById('compareBtn').onclick = async () => {
  const conceptA = document.getElementById('compAInput').value.trim();
  const conceptB = document.getElementById('compBInput').value.trim();
  if (!conceptA || !conceptB) return alert("Dono concepts likhein (e.g., WML aur XSL)!");

  const btn = document.getElementById('compareBtn');
  btn.disabled = true; btn.textContent = "⏳ Comparing & Sketching...";
  try {
    const res = await fetch('/api/compare', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conceptA, conceptB })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    const diagramsGridHtml = (data.diagramA || data.diagramB) ? `
      <div class="arch-diagrams-grid">
        ${buildArchitectureSvg(data.diagramA, '#38bdf8')}
        ${buildArchitectureSvg(data.diagramB, '#facc15')}
      </div>
    ` : '';

    const box = document.getElementById('compareResult');
    box.innerHTML = `
      <h4 style="color:#4ade80; margin-bottom:8px;">📊 ${data.title}</h4>
      <table class="comp-table">
        <thead><tr><th>Feature / Criteria</th><th>${conceptA}</th><th>${conceptB}</th></tr></thead>
        <tbody>
          ${(data.rows || []).map(r => `<tr><td><b>${r.feature}</b></td><td>${r.valA}</td><td>${r.valB}</td></tr>`).join('')}
        </tbody>
      </table>
      ${diagramsGridHtml}
      ${data.examTip ? `<p style="margin-top:12px; color:#facc15; font-size:0.88rem;">💡 <b>Exam Memory Trick:</b> ${data.examTip}</p>` : ''}
    `;
    box.classList.remove('hidden');
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false; btn.textContent = "⚡ Compare Now";
  }
};

// --- 1-CLICK DEEP UNIVERSITY ASSIGNMENT WRITER ---
document.getElementById('buildAssignBtn').onclick = async () => {
  const title = document.getElementById('assignTitleInput').value.trim();
  const course = document.getElementById('assignCourseInput').value.trim();
  const studentInfo = document.getElementById('assignStudentInput').value.trim()
    || document.getElementById('studentName').value.trim()
    || "University Student";
  const rollNo = document.getElementById('assignRollInput').value.trim();
  const teacherName = document.getElementById('assignTeacherInput').value.trim();

  if (!title) return alert("Assignment topic likhein!");

  const btn = document.getElementById('buildAssignBtn');
  btn.disabled = true; btn.textContent = "⏳ Researching & Writing Deep Assignment...";
  try {
    const res = await fetch('/api/assignment', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, course, studentInfo, rollNo, teacherName })
    });
    const a = await res.json();
    if (!res.ok) throw new Error(a.error);

    const crit = a.criticalAnalysis || {};
    const suggestedFileName = `${(a.rollNo || 'RollNo').replace(/\s+/g, '')}_${(a.courseName || 'Course').replace(/[^a-zA-Z0-9]+/g, '')}_Assignment.pdf`;

    const allDiagrams = Array.isArray(a.diagrams) && a.diagrams.length
      ? a.diagrams
      : (a.diagramSpec ? [a.diagramSpec] : []);

    const matchedDiagrams = allDiagrams.filter(d => {
      const target = String(d.attachToHeading || '').trim().toLowerCase();
      return (a.coreSections || []).some(s => s.heading.trim().toLowerCase() === target);
    });
    const generalDiagrams = allDiagrams.filter(d => !matchedDiagrams.includes(d));

    const preview = document.getElementById('assignmentPreview');
    preview.innerHTML = `
      <div style="text-align:center; border-bottom:2.5px solid #0f766e; padding-bottom:16px; margin-bottom:16px;">
        <div style="font-size:0.75rem; font-weight:800; letter-spacing:1.8px; color:#0f766e; text-transform:uppercase;">University Academic Submission • Course Assignment</div>
        <div class="res-name" style="font-size:1.6rem; margin:6px 0 4px;">${a.assignmentTitle}</div>
        <div class="res-role" style="font-size:0.95rem;">Course: ${a.courseName}</div>
        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-top:14px; padding:10px 14px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:6px; font-size:0.83rem; color:#1e293b; text-align:left;">
          <div><b>Submitted By:</b> ${a.submittedBy}${a.rollNo ? ` • <b>Roll No:</b> ${a.rollNo}` : ''}</div>
          ${a.submittedTo ? `<div><b>Submitted To:</b> ${a.submittedTo}</div>` : ''}
          <div><b>Submission Date:</b> ${new Date().toLocaleDateString()}</div>
        </div>
      </div>

      ${(a.tableOfContents && a.tableOfContents.length) ? `
        <div class="res-sec-title">Table of Contents (Structure Overview)</div>
        <ul style="padding-left:20px; margin-top:6px; font-size:0.85rem; color:#1e293b; line-height:1.55;">
          ${a.tableOfContents.map(item => `<li>${item}</li>`).join('')}
        </ul>
      ` : ''}

      <div class="res-sec-title">1. Introduction & Background</div>
      <p class="res-summary" style="text-align:justify; line-height:1.65;">${a.introduction}</p>

      ${(a.coreSections || []).map((s, idx) => {
        const cleanSecHeading = s.heading.replace(/^\d+\.\s*/, '');
        const secDiagrams = allDiagrams.filter(d => String(d.attachToHeading || '').trim().toLowerCase() === s.heading.trim().toLowerCase());
        return `
          <div class="res-sec-title">${idx + 2}. ${cleanSecHeading}</div>
          <p class="res-summary" style="text-align:justify; line-height:1.65;">${s.content}</p>
          ${(s.bullets && s.bullets.length) ? `
            <ul style="padding-left:22px; margin-top:8px; font-size:0.87rem; color:#1e293b; line-height:1.55;">
              ${s.bullets.map(b => `<li style="margin-bottom:5px;">${formatInlineBold(b)}</li>`).join('')}
            </ul>
          ` : ''}
          ${secDiagrams.map((d, dIdx) => buildAssignmentDiagramSvg(d, '', idx * 10 + dIdx)).join('')}
        `;
      }).join('')}

      ${generalDiagrams.map((d, gIdx) => `
        <div class="res-sec-title">Visual Diagram: ${d.title || `Diagram ${gIdx + 1}`}</div>
        ${buildAssignmentDiagramSvg(d, a.diagram || '', 50 + gIdx)}
      `).join('')}

      ${a.comparisonTable && a.comparisonTable.rows ? `
        <div class="res-sec-title">Comparative Technical Analysis</div>
        <table style="width:100%; border-collapse:collapse; margin-top:8px; font-size:0.83rem; color:#0f172a;">
          <thead>
            <tr style="background:#0f766e; color:#ffffff;">
              ${(a.comparisonTable.headers || []).map(h => `<th style="border:1px solid #cbd5e1; padding:8px 10px; text-align:left;">${h}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${a.comparisonTable.rows.map((row, rIdx) => `
              <tr style="background:${rIdx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                ${row.map((cell, cIdx) => `<td style="border:1px solid #cbd5e1; padding:8px 10px; ${cIdx === 0 ? 'font-weight:700;' : ''}">${formatInlineBold(cell)}</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      ` : ''}

      <div class="res-sec-title">Critical Analysis, Limitations & Future Scope</div>
      ${crit.overview ? `<p class="res-summary" style="text-align:justify; line-height:1.65;">${crit.overview}</p>` : ''}
      ${(crit.strengths && crit.strengths.length) ? `
        <div style="margin-top:8px; font-size:0.85rem; color:#0f172a;"><b>Key Strengths & Benefits:</b></div>
        <ul style="padding-left:22px; margin-top:4px; font-size:0.86rem; color:#1e293b; line-height:1.5;">
          ${crit.strengths.map(st => `<li>${formatInlineBold(st)}</li>`).join('')}
        </ul>
      ` : ''}
      ${(crit.limitations && crit.limitations.length) ? `
        <div style="margin-top:8px; font-size:0.85rem; color:#0f172a;"><b>Limitations & Constraints:</b></div>
        <ul style="padding-left:22px; margin-top:4px; font-size:0.86rem; color:#1e293b; line-height:1.5;">
          ${crit.limitations.map(lm => `<li>${formatInlineBold(lm)}</li>`).join('')}
        </ul>
      ` : ''}
      ${(crit.futureScope && crit.futureScope.length) ? `
        <div style="margin-top:8px; font-size:0.85rem; color:#0f172a;"><b>Future Scope & Recommendations:</b></div>
        <ul style="padding-left:22px; margin-top:4px; font-size:0.86rem; color:#1e293b; line-height:1.5;">
          ${crit.futureScope.map(fs => `<li>${formatInlineBold(fs)}</li>`).join('')}
        </ul>
      ` : ''}

      <div class="res-sec-title">Conclusion</div>
      <p class="res-summary" style="text-align:justify; line-height:1.65;">${a.conclusion}</p>

      ${(a.references && a.references.length) ? `
        <div class="res-sec-title">References & Citations</div>
        <ol style="padding-left:22px; font-size:0.82rem; color:#334155; line-height:1.55;">
          ${a.references.map(r => `<li style="margin-bottom:4px;">${r}</li>`).join('')}
        </ol>
      ` : ''}

      <div style="margin-top:16px; padding:11px 14px; background:#f0fdfa; border:1px solid #99f6e4; border-radius:6px; font-size:0.81rem; color:#115e59;">
        <b>✅ Pre-Submission Checklist:</b> Verify rubric alignment & word/page limit • Run plagiarism/AI check per university policy • Save as <b>${suggestedFileName}</b> • Re-open uploaded file to confirm it is not blank/corrupt.
      </div>
    `;
    preview.classList.remove('hidden');
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false; btn.textContent = "📝 Generate Academic Assignment";
  }
};

document.getElementById('copyAssignBtn').onclick = () => {
  const preview = document.getElementById('assignmentPreview');
  if (preview.classList.contains('hidden')) return alert("Pehle assignment generate karein!");
  navigator.clipboard.writeText(preview.innerText);
  showStatus("📋 Assignment text copied!");
};

document.getElementById('printAssignBtn').onclick = () => {
  if (document.getElementById('assignmentPreview').classList.contains('hidden')) return alert("Pehle assignment generate karein!");
  document.body.classList.add('print-assign');
  window.print();
  document.body.classList.remove('print-assign');
};

// Resume Photo Upload Handler
document.getElementById('resumePhotoInput').onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    resumePhotoDataUrl = reader.result;
    document.getElementById('photoStatus').textContent = `✅ ${file.name} attached`;
    const existingImg = document.querySelector('#resumePreview .res-photo');
    if (existingImg) existingImg.src = resumePhotoDataUrl;
  };
  reader.readAsDataURL(file);
};

// AI Resume Builder
document.getElementById('buildResumeBtn').onclick = async () => {
  const rawDetails = document.getElementById('resumeRawInput').value.trim();
  if (!rawDetails) return alert("Pehle apni basic details likhein!");

  const btn = document.getElementById('buildResumeBtn');
  btn.disabled = true;
  btn.textContent = "⏳ Crafting Executive Resume...";

  try {
    const res = await fetch('/api/resume', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawDetails })
    });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error);

    const cleanSkills = (r.skills || [])
      .flatMap(s => String(s).split('|'))
      .map(s => s.trim())
      .filter(Boolean);

    const contactHtml = String(r.contact || '')
      .split('|')
      .map(c => c.trim())
      .filter(Boolean)
      .join('<br>');

    const photoHtml = resumePhotoDataUrl
      ? `<img src="${resumePhotoDataUrl}" alt="Profile Photo" class="res-photo" />`
      : '';

    const preview = document.getElementById('resumePreview');
    preview.innerHTML = `
      <div class="res-header">
        <div class="res-profile-left">
          ${photoHtml}
          <div>
            <div class="res-name">${r.fullName || 'Student Name'}</div>
            <div class="res-role">${r.headline || ''}</div>
          </div>
        </div>
        <div class="res-contact">${contactHtml}</div>
      </div>

      ${r.summary ? `
        <div class="res-sec-title">Professional Summary</div>
        <p class="res-summary">${r.summary}</p>
      ` : ''}

      ${cleanSkills.length ? `
        <div class="res-sec-title">Technical & Core Skills</div>
        <div class="res-tags">${cleanSkills.map(s => `<span class="res-tag">${s}</span>`).join('')}</div>
      ` : ''}

      ${(r.projects && r.projects.length) ? `
        <div class="res-sec-title">Key Projects</div>
        ${r.projects.map(p => `
          <div class="res-item">
            <div class="res-item-head">
              <span>${p.title || 'Project'} ${p.tech ? `<span class="res-sub">(${p.tech})</span>` : ''}</span>
            </div>
            <ul>${(p.bullets || []).filter(Boolean).map(b => `<li>${b}</li>`).join('')}</ul>
          </div>
        `).join('')}
      ` : ''}

      ${(r.experience && r.experience.length) ? `
        <div class="res-sec-title">Experience & Activities</div>
        ${r.experience.map(ex => {
          const role = ex.role || ex.title || ex.position || 'Contributor';
          const org = ex.org || ex.company || ex.organization || '';
          const dur = ex.duration || ex.year || ex.date || '';
          return `
            <div class="res-item">
              <div class="res-item-head">
                <span>${role}${org ? ` <span class="res-sub">— ${org}</span>` : ''}</span>
                ${dur ? `<span class="res-date">${dur}</span>` : ''}
              </div>
              <ul>${(ex.bullets || []).filter(Boolean).map(b => `<li>${b}</li>`).join('')}</ul>
            </div>
          `;
        }).join('')}
      ` : ''}

      ${(r.education && r.education.length) ? `
        <div class="res-sec-title">Education</div>
        ${r.education.map(e => `
          <div class="res-item">
            <div class="res-item-head">
              <span>${e.degree || ''}${e.institution ? ` <span class="res-sub">— ${e.institution}</span>` : ''}</span>
              ${e.year ? `<span class="res-date">${e.year}</span>` : ''}
            </div>
          </div>
        `).join('')}
      ` : ''}
    `;
    preview.classList.remove('hidden');
  } catch (err) {
    alert("Error: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ Build Pro Resume";
  }
};

// Save Resume as Clean PDF
document.getElementById('printResumeBtn').onclick = () => {
  if (document.getElementById('resumePreview').classList.contains('hidden')) {
    return alert("Pehle 'Build Pro Resume' par click karein!");
  }
  document.body.classList.remove('print-assign');
  window.print();
};

// Export TXT & PPT
document.getElementById('downloadBtn').onclick = () => {
  const txt = `SCHOLARPULSE AI STUDY BLUEPRINT:\n\n${document.getElementById('summaryList').innerText}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
  a.download = 'ScholarPulse_Blueprint.txt';
  a.click();
};

document.getElementById('pptBtn').onclick = () => {
  if (!currentData) return alert("Generate workspace first!");
  const name = document.getElementById('studentName').value.trim() || "Student";
  const pptx = new PptxGenJS();

  let s1 = pptx.addSlide();
  s1.background = { color: "0B1120" };
  s1.addText(currentData.topicTitle || "ScholarPulse AI Presentation", { x: 0.8, y: 2.0, w: 8.5, fontSize: 30, bold: true, color: "22C55E" });
  s1.addText(`Prepared by: ${name} | ScholarPulse AI`, { x: 0.8, y: 3.1, w: 8.5, fontSize: 16, color: "CBD5E1" });

  (currentData.sections || []).forEach((sec, i) => {
    let slide = pptx.addSlide();
    slide.background = { color: "0F172A" };
    slide.addText(`${i + 1}. ${sec.title}`, { x: 0.6, y: 0.4, w: 8.8, fontSize: 20, bold: true, color: "38BDF8" });
    slide.addText(sec.points.map(p => `• ${p}`).join('\n'), { x: 0.6, y: 1.2, w: 8.8, h: 2.3, fontSize: 14, color: "F8FAFC" });
    if (sec.diagram) slide.addText(sec.diagram, { x: 0.6, y: 3.6, w: 8.8, h: 1.7, fontSize: 11, fontFace: "Courier New", color: "FACC15" });
  });
  pptx.writeFile({ fileName: "ScholarPulse_Presentation.pptx" });
};