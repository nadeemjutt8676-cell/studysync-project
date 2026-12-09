pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const SAMPLE_TEXT = `Multi-Cycle Datapath breaks instruction execution into 5 steps (IF, ID, EX, MEM, WB), where each step takes 1 clock cycle. Functional units like the ALU and Memory are shared across cycles using temporary registers (IR, MDR, A, B, ALUOut), and a Finite State Machine (FSM) controls the signals.`;
const notesInput = document.getElementById('notesInput');
const statusMsg = document.getElementById('statusMsg');
const resultsSection = document.getElementById('resultsSection');

let currentData = null, uploadedPdfFile = null, uploadedImage = null, resumePhotoDataUrl = '';
let quizData = [], score = 0, answeredCount = 0, seconds = 300, timerStarted = false;
let starredSet = new Set(), showOnlyStarred = false, chartInstance = null;
let currentVivaQuestion = '', vivaHistory = [];

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
}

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
      ${sec.visual
        ? buildAssignmentDiagramSvg(sec.visual, '', 100 + idx)
        : (sec.diagram && sec.diagram.trim() ? `<div class="diag-box"><span>📊 ARCHITECTURE / FLOW DIAGRAM</span><pre>${escapeXml(sec.diagram)}</pre></div>` : '')}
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

  const queryHint = '';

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
function matchDiagrams(diagrams, sections) {
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const map = sections.map(() => []);
  const leftovers = [];
  diagrams.forEach(d => {
    const t = norm(d.attachToHeading);
    const i = t ? sections.findIndex(s => { const h = norm(s.heading); return h === t || h.includes(t) || t.includes(h); }) : -1;
    if (i >= 0) map[i].push(d); else leftovers.push(d);
  });
  const extra = [];
  leftovers.forEach(d => {
    const free = map.findIndex(m => !m.length);
    if (free >= 0) map[free].push(d); else extra.push(d);
  });
  return { map, extra };
}

function renderAssignment(a) {
  const E = escapeXml, B = (t) => formatInlineBold(E(t));
  const sections = a.coreSections || [];
  const crit = a.criticalAnalysis || {};
  const { map, extra } = matchDiagrams(Array.isArray(a.diagrams) ? a.diagrams : [], sections);
  const toc = [];
  const H = (t) => { const label = `${toc.length + 1}. ${t}`; toc.push(label); return `<div class="res-sec-title">${E(label)}</div>`; };
  const P = (t) => `<p class="res-summary" style="text-align:justify; line-height:1.65;">${E(t)}</p>`;
  const UL = (items) => `<ul style="padding-left:22px; margin-top:6px; font-size:0.87rem; color:#1e293b; line-height:1.55;">${items.map(i => `<li style="margin-bottom:4px;">${B(i)}</li>`).join('')}</ul>`;
  const LBL = (t) => `<div style="margin-top:8px; font-size:0.85rem; color:#0f172a;"><b>${t}</b></div>`;

  let body = '';

  if (a.abstract) {
    body += H('Abstract') + P(a.abstract);
    if (a.keywords && a.keywords.length) body += `<p style="font-size:0.85rem; margin-top:6px;"><b>Keywords:</b> <i>${E(a.keywords.join(', '))}</i></p>`;
  }

  body += H('Introduction & Objectives') + P(a.introduction || '');
  if (a.objectives && a.objectives.length) body += LBL('Objectives of this Assignment:') + UL(a.objectives);

  sections.forEach((s, i) => {
    body += H(s.heading.replace(/^\d+\.\s*/, '')) + P(s.content);
    if (s.bullets && s.bullets.length) body += UL(s.bullets);
    body += map[i].map((d, k) => buildAssignmentDiagramSvg(d, '', i * 10 + k)).join('');
  });
  body += extra.map((d, k) => buildAssignmentDiagramSvg(d, '', 50 + k)).join('');

  if (a.comparisonTable && a.comparisonTable.rows && a.comparisonTable.rows.length) {
    body += H('Comparative Technical Analysis') + `
      <table style="width:100%; border-collapse:collapse; margin-top:8px; font-size:0.83rem; color:#0f172a; page-break-inside:avoid;">
        <thead><tr style="background:#0f766e; color:#ffffff;">
          ${(a.comparisonTable.headers || []).map(h => `<th style="border:1px solid #cbd5e1; padding:8px 10px; text-align:left;">${E(h)}</th>`).join('')}
        </tr></thead>
        <tbody>${a.comparisonTable.rows.map((row, r) => `
          <tr style="background:${r % 2 ? '#f8fafc' : '#ffffff'};">
            ${row.map((cell, c) => `<td style="border:1px solid #cbd5e1; padding:8px 10px; ${c === 0 ? 'font-weight:700;' : ''}">${B(cell)}</td>`).join('')}
          </tr>`).join('')}
        </tbody>
      </table>`;
  }

  body += H('Critical Analysis, Limitations & Future Scope');
  if (crit.overview) body += P(crit.overview);
  if (crit.strengths && crit.strengths.length) body += LBL('Key Strengths & Benefits:') + UL(crit.strengths);
  if (crit.limitations && crit.limitations.length) body += LBL('Limitations & Constraints:') + UL(crit.limitations);
  if (crit.futureScope && crit.futureScope.length) body += LBL('Future Scope & Recommendations:') + UL(crit.futureScope);

  body += H('Conclusion') + P(a.conclusion || '');

  if (a.references && a.references.length) {
    body += `<div class="res-sec-title">References</div>
      <ol style="padding-left:22px; font-size:0.82rem; color:#334155; line-height:1.55;">
        ${a.references.map(r => `<li style="margin-bottom:4px;">${E(r)}</li>`).join('')}
      </ol>`;
  }

  const cover = `
    <div class="assign-cover">
      <div style="font-size:0.8rem; font-weight:800; letter-spacing:2px; color:#0f766e; text-transform:uppercase;">Course Assignment</div>
      <div style="font-size:2rem; font-weight:800; color:#0f172a; line-height:1.25;">${E(a.assignmentTitle)}</div>
      <div style="font-size:1.05rem; color:#0f766e; font-weight:700;">${E(a.courseName)}</div>
      <div style="margin:18px auto 0; padding:14px 22px; border:1px solid #cbd5e1; border-radius:8px; background:#f8fafc; text-align:left; font-size:0.95rem; line-height:2; min-width:300px;">
        <div><b>Submitted By:</b> ${E(a.submittedBy)}</div>
        ${a.rollNo ? `<div><b>Roll No:</b> ${E(a.rollNo)}</div>` : ''}
        ${a.submittedTo ? `<div><b>Submitted To:</b> ${E(a.submittedTo)}</div>` : ''}
        <div><b>Date:</b> ${new Date().toLocaleDateString('en-GB')}</div>
      </div>
    </div>`;

  const tocHtml = `
    <div class="res-sec-title" style="margin-top:0;">Table of Contents</div>
    <div style="font-size:0.9rem; line-height:2; color:#1e293b; margin-bottom:10px;">${toc.map(t => `<div>${E(t)}</div>`).join('')}<div>${toc.length + 1}. References</div></div>`;

  const fileName = `${(a.rollNo || 'RollNo').replace(/\s+/g, '')}_${(a.courseName || 'Course').replace(/[^a-zA-Z0-9]+/g, '')}_Assignment.pdf`;
  const checklist = `
    <div class="no-print" style="margin-top:16px; padding:11px 14px; background:#f0fdfa; border:1px solid #99f6e4; border-radius:6px; font-size:0.81rem; color:#115e59;">
      <b>✅ Pre-Submission Checklist:</b> Text par click karke edit karein • <b>References manually verify karein</b> (AI galat references de sakta hai) • Rubric aur page limit check karein • Plagiarism/AI check university policy ke mutabiq • Save as <b>${E(fileName)}</b>
    </div>`;

  return cover + tocHtml + body + checklist;
}

document.getElementById('buildAssignBtn').onclick = async () => {
  const title = document.getElementById('assignTitleInput').value.trim();
  const course = document.getElementById('assignCourseInput').value.trim();
  const studentInfo = document.getElementById('assignStudentInput').value.trim()
    || document.getElementById('studentName').value.trim() || "University Student";
  const rollNo = document.getElementById('assignRollInput').value.trim();
  const teacherName = document.getElementById('assignTeacherInput').value.trim();
  const level = document.getElementById('assignLevelSelect').value;
  if (!title) return alert("Assignment topic likhein!");

  const btn = document.getElementById('buildAssignBtn');
  btn.disabled = true; btn.textContent = "⏳ Researching & Writing Assignment...";
  try {
    const res = await fetch('/api/assignment', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, course, studentInfo, rollNo, teacherName, level })
    });
    const a = await res.json();
    if (!res.ok) throw new Error(a.error);
    if (!a.coreSections || !a.coreSections.length) throw new Error("AI ne incomplete assignment di, dobara try karein.");

    const preview = document.getElementById('assignmentPreview');
    preview.innerHTML = renderAssignment(a);
    preview.contentEditable = 'true';
    preview.spellcheck = true;
    preview.classList.remove('hidden');
    showStatus("✅ Assignment ready — kisi bhi text par click karke edit kar sakte hain.");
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

// Boxes + arrows ka flow diagram PPT slide par draw karta hai
function drawFlowDiagram(pptx, slide, visual, area) {
  const stages = visual.stages;
  const n = stages.length;
  const gap = 0.9;
  const colW = (area.w - gap * (n - 1)) / n;
  const headH = 0.5;
  const nodesTop = area.y + headH + 0.25;
  const nodesH = area.h - headH - 0.4;
  const themes = [
    { head: '334155', headText: 'F8FAFC', box: '0F172A', stroke: '94A3B8', text: 'F8FAFC', arrow: '94A3B8' },
    { head: '0F766E', headText: 'FFFFFF', box: '0B2B2B', stroke: '2DD4BF', text: 'CCFBF1', arrow: '2DD4BF' },
    { head: '1D4ED8', headText: 'FFFFFF', box: '0B1E44', stroke: '38BDF8', text: 'DBEAFE', arrow: '22C55E' }
  ];
  const colX = i => area.x + i * (colW + gap);
  const nodeBox = (cnt, k) => {
    const step = nodesH / cnt;
    const h = Math.min(0.85, step - 0.25);
    const cy = nodesTop + step * (k + 0.5);
    return { x: 0, y: cy - h / 2, h, cy };
  };

  // 1) column panels + headers + node boxes
  stages.forEach((st, i) => {
    const t = themes[i % themes.length];
    const x = colX(i);
    slide.addShape(pptx.ShapeType.roundRect, { x, y: area.y, w: colW, h: area.h, fill: { color: '111C33' }, line: { color: '334155', width: 1 }, rectRadius: 0.1 });
    slide.addText(st.stageTitle || `Stage ${i + 1}`, { shape: pptx.ShapeType.roundRect, x, y: area.y, w: colW, h: headH, fill: { color: t.head }, line: { color: t.head }, rectRadius: 0.1, color: t.headText, bold: true, fontSize: 14, align: 'center', valign: 'middle', fit: 'shrink' });
    st.nodes.forEach((label, k) => {
      const b = nodeBox(st.nodes.length, k);
      slide.addText(label, { shape: pptx.ShapeType.roundRect, x: x + 0.15, y: b.y, w: colW - 0.3, h: b.h, fill: { color: t.box }, line: { color: t.stroke, width: 1.5 }, rectRadius: 0.08, color: t.text, bold: true, fontSize: 14, align: 'center', valign: 'middle', fit: 'shrink' });
    });
  });

  // 2) arrows between neighbouring stages (har node kam se kam ek arrow se judta hai)
  for (let c = 0; c < n - 1; c++) {
    const a = stages[c].nodes.length, b = stages[c + 1].nodes.length;
    const pairs = [];
    if (a >= b) for (let i = 0; i < a; i++) pairs.push([i, Math.min(b - 1, Math.floor(i * b / a))]);
    else for (let j = 0; j < b; j++) pairs.push([Math.min(a - 1, Math.floor(j * a / b)), j]);

    const arrowColor = themes[(c + 1) % themes.length].arrow;
    pairs.forEach(([i, j]) => {
      const x1 = colX(c) + colW - 0.15, x2 = colX(c + 1) + 0.15;
      const y1 = nodeBox(a, i).cy, y2 = nodeBox(b, j).cy;
      slide.addShape(pptx.ShapeType.line, {
        x: x1, y: Math.min(y1, y2), w: x2 - x1, h: Math.abs(y2 - y1),
        flipV: y2 < y1,
        line: { color: arrowColor, width: 2, endArrowType: 'triangle' }
      });
    });
  }
}

document.getElementById('pptBtn').onclick = () => {
  if (!currentData) return alert("Pehle Study Workspace generate karein!");
  const name = document.getElementById('studentName').value.trim() || "Student";
  const mode = document.getElementById('modeSelect').value;
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 (16:9)
  pptx.title = currentData.topicTitle || 'ScholarPulse Presentation';
  pptx.author = name;

  const C = { bg: '0B1120', panel: '111C33', green: '22C55E', blue: '38BDF8', yellow: 'FACC15', text: 'F8FAFC', muted: '94A3B8' };
  const clean = s => String(s || '').replace(/\*\*/g, '').trim();
  const cleanTitle = t => clean(t).replace(/^(Slide\s*\d+[:.-]?\s*|\d+\.\s*)/i, '');

  pptx.defineSlideMaster({
    title: 'MAIN',
    background: { color: C.bg },
    objects: [
      { rect: { x: 0, y: 0, w: 0.18, h: 7.5, fill: { color: C.green } } },
      { text: { text: 'ScholarPulse AI', options: { x: 0.5, y: 7.05, w: 4, h: 0.3, fontSize: 10, color: C.muted } } }
    ],
    slideNumber: { x: 12.3, y: 7.05, color: C.muted, fontSize: 10 }
  });

  // 1) Title slide
  const s1 = pptx.addSlide({ masterName: 'MAIN' });
  s1.addText(currentData.topicTitle || 'Presentation', { x: 0.8, y: 2.2, w: 11.5, h: 1.6, fontSize: 40, bold: true, color: C.green, valign: 'middle', fit: 'shrink' });
  s1.addShape(pptx.ShapeType.rect, { x: 0.8, y: 3.9, w: 2.2, h: 0.06, fill: { color: C.blue }, line: { color: C.blue } });
  s1.addText(`Presented by: ${name}`, { x: 0.8, y: 4.15, w: 11, h: 0.5, fontSize: 20, color: C.text });
  s1.addText(`${mode} • ${new Date().toLocaleDateString('en-GB')}`, { x: 0.8, y: 4.7, w: 11, h: 0.4, fontSize: 14, color: C.muted });

  const sections = currentData.sections || [];

  // 2) Agenda slide
  const agenda = pptx.addSlide({ masterName: 'MAIN' });
  agenda.addText('Agenda', { x: 0.7, y: 0.4, w: 11, h: 0.8, fontSize: 32, bold: true, color: C.blue });
  const half = Math.ceil(sections.length / 2);
  [sections.slice(0, half), sections.slice(half)].forEach((group, col) => {
    if (!group.length) return;
    agenda.addText(
      group.map((s, i) => ({ text: `${col * half + i + 1}.  ${cleanTitle(s.title)}`, options: { breakLine: true } })),
      { x: 0.7 + col * 6.2, y: 1.5, w: 5.9, h: 5, fontSize: 16, color: C.text, valign: 'top', paraSpaceAfter: 10, fit: 'shrink' }
    );
  });

  // 3) Content slides (+ alag full-width diagram slide)
  sections.forEach((sec, i) => {
    const points = (sec.points || []).map(clean).filter(Boolean);
    const chunks = [];
    for (let k = 0; k < points.length; k += 5) chunks.push(points.slice(k, k + 5));
    if (!chunks.length) chunks.push([]);

    chunks.forEach((chunk, ci) => {
      const slide = pptx.addSlide({ masterName: 'MAIN' });
      const hasAscii = ci === 0 && !sec.visual && sec.diagram && sec.diagram.trim();
      const title = `${i + 1}. ${cleanTitle(sec.title)}${ci > 0 ? ' (cont.)' : ''}`;

      slide.addText(title, { x: 0.6, y: 0.35, w: 12, h: 0.8, fontSize: 28, bold: true, color: C.blue, fit: 'shrink' });
      slide.addShape(pptx.ShapeType.rect, { x: 0.6, y: 1.2, w: 1.5, h: 0.05, fill: { color: C.green }, line: { color: C.green } });

      const totalChars = chunk.join('').length;
      const fontSize = totalChars > 600 ? 14 : totalChars > 400 ? 16 : 18;
      const textW = hasAscii ? 6.6 : 12;

      slide.addText(
        chunk.map(p => ({ text: p, options: { bullet: { indent: 18 }, breakLine: true } })),
        { x: 0.6, y: 1.5, w: textW, h: 5.2, fontSize, color: C.text, valign: 'top', paraSpaceAfter: 10, fit: 'shrink' }
      );

      if (hasAscii) { // purani kits ke liye fallback
        const maxLine = Math.max(...sec.diagram.split('\n').map(l => l.length));
        slide.addShape(pptx.ShapeType.roundRect, { x: 7.5, y: 1.5, w: 5.3, h: 5.2, fill: { color: C.panel }, line: { color: C.blue, width: 1, dashType: 'dash' }, rectRadius: 0.1 });
        slide.addText(sec.diagram, { x: 7.7, y: 1.7, w: 4.9, h: 4.8, fontFace: 'Courier New', fontSize: maxLine > 55 ? 8 : maxLine > 40 ? 10 : 12, color: C.yellow, valign: 'top', fit: 'shrink' });
      }

      if (sec.speakerNote) slide.addNotes(clean(sec.speakerNote));
    });

    // Asli boxes + arrows wali diagram slide
    if (sec.visual && sec.visual.stages && sec.visual.stages.length >= 2) {
      const ds = pptx.addSlide({ masterName: 'MAIN' });
      ds.addText(`${i + 1}. ${cleanTitle(sec.title)} — Diagram`, { x: 0.6, y: 0.35, w: 12, h: 0.8, fontSize: 26, bold: true, color: C.blue, fit: 'shrink' });
      ds.addShape(pptx.ShapeType.rect, { x: 0.6, y: 1.2, w: 1.5, h: 0.05, fill: { color: C.yellow }, line: { color: C.yellow } });
      drawFlowDiagram(pptx, ds, sec.visual, { x: 0.7, y: 1.6, w: 11.9, h: 5.0 });
      if (sec.speakerNote) ds.addNotes(clean(sec.speakerNote));
    }
  });

  // 4) Quick revision slide (SHORT flashcards)
  const shorts = (currentData.flashcards || []).filter(c => c.type !== 'LONG').slice(0, 5);
  if (shorts.length) {
    const qr = pptx.addSlide({ masterName: 'MAIN' });
    qr.addText('⚡ Quick Revision', { x: 0.7, y: 0.4, w: 11, h: 0.8, fontSize: 30, bold: true, color: C.yellow });
    const rows = [[
      { text: 'Question', options: { bold: true, color: '052E16', fill: { color: C.green } } },
      { text: 'Answer', options: { bold: true, color: '052E16', fill: { color: C.green } } }
    ]].concat(shorts.map(c => [
      { text: clean(c.question), options: { color: C.text, fill: { color: C.panel } } },
      { text: clean(c.answer), options: { color: C.text, fill: { color: C.panel } } }
    ]));
    qr.addTable(rows, { x: 0.7, y: 1.4, w: 12, colW: [4.5, 7.5], fontSize: 13, border: { type: 'solid', color: '334155', pt: 1 }, valign: 'middle' });
  }

  // 5) Thank-you slide
  const end = pptx.addSlide({ masterName: 'MAIN' });
  end.addText('Thank You!', { x: 0.8, y: 2.6, w: 11.5, h: 1.2, fontSize: 48, bold: true, color: C.green, align: 'center' });
  end.addText('Questions & Discussion', { x: 0.8, y: 3.9, w: 11.5, h: 0.6, fontSize: 22, color: C.muted, align: 'center' });

  const safeName = (currentData.topicTitle || 'Presentation').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40);
  pptx.writeFile({ fileName: `${safeName}.pptx` });
  showStatus("📊 PowerPoint ready!");
};