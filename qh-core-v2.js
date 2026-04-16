/* ═══════════════════════════════════════════════════════
   QuizHost — Shared Core Library
   All 4 pages reference window.QH for consistent data ops
═══════════════════════════════════════════════════════ */
window.QH = (function () {

  /* ── KEYS ── */
  const K = {
    users:   'qh2_users',
    exams:   'qh2_exams',
    subs:    'qh2_subs',
    session: 'qh2_session',
    ejsCfg:  'qh2_ejs',
  };

  /* ── RAW READ/WRITE ── */
  const get  = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const set  = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  /* ── COLLECTIONS ── */
  const users   = () => get(K.users)   || [];
  const exams   = () => get(K.exams)   || [];
  const subs    = () => get(K.subs)    || [];
  const session = () => get(K.session);
  const ejsCfg  = () => get(K.ejsCfg)  || {};

  const saveUsers = v => set(K.users,  v);
  const saveExams = v => set(K.exams,  v);
  const saveSubs  = v => set(K.subs,   v);
  const saveEjs   = v => set(K.ejsCfg, v);

  /* ── SESSION ── */
  function setSession(user) {
    const s = { ...user }; delete s.password;
    set(K.session, s);
    return s;
  }
  function clearSession() { localStorage.removeItem(K.session); }

  /* ── AUTH ── */
  function register({ firstName, lastName, email, password, role, org, roll }) {
    const all = users();
    if (all.find(u => u.email === email)) return { ok: false, err: 'Email already registered.' };
    if (password.length < 6)             return { ok: false, err: 'Password must be 6+ characters.' };
    if (!/\S+@\S+\.\S+/.test(email))     return { ok: false, err: 'Invalid email address.' };
    const user = {
      id: 'u_' + Date.now() + '_' + Math.random().toString(36).slice(2,6),
      firstName, lastName, email: email.toLowerCase().trim(),
      password: btoa(password), role, org: org||'', roll: roll||'',
      createdAt: new Date().toISOString(),
    };
    all.push(user); saveUsers(all);
    return { ok: true, user: setSession(user) };
  }

  function login({ email, password, role }) {
    const user = users().find(u => u.email === email.toLowerCase().trim() && u.password === btoa(password));
    if (!user)              return { ok: false, err: 'Incorrect email or password.' };
    if (user.role !== role) return { ok: false, err: `This account is a ${user.role === 'host' ? 'Host/Teacher' : 'Student'} account. Switch the tab above.` };
    return { ok: true, user: setSession(user) };
  }

  /* ── EXAM HELPERS ── */
  function getExam(id)   { return exams().find(e => e.id === id) || null; }
  function myExams(uid)  { return exams().filter(e => e.hostId === uid); }
  function mySubs(uid)   { return subs().filter(s => s.studentId === uid); }
  function examSubs(eid) { return subs().filter(s => s.examId === eid); }

  function isExpired(exam) {
    return Date.now() > (exam.startedAt + exam.duration * 60000);
  }

  function publishExam(data) {
    const id   = 'ex_' + Date.now() + '_' + Math.random().toString(36).slice(2,6);
    const exam = {
      id,
      ...data,
      status: 'live',
      startedAt: Date.now(),
      answersAdded: data.ansMode === 'now',
      createdAt: new Date().toISOString(),
    };
    const all = exams(); all.push(exam); saveExams(all);
    return exam;
  }

  function updateExamAnswers(examId, updatedQuestions) {
    const all  = exams();
    const idx  = all.findIndex(e => e.id === examId);
    if (idx < 0) return false;
    all[idx].questions    = updatedQuestions;
    all[idx].answersAdded = true;
    saveExams(all);

    // Re-grade all submissions
    const allSubs = subs();
    allSubs.forEach(s => {
      if (s.examId !== examId) return;
      let score = 0;
      s.answers = s.answers.map((a, i) => {
        const q = updatedQuestions[i];
        const r = gradeOne(q, a.userAnswer);
        score  += r.points;
        return { ...a, correct: r.correct, points: r.points };
      });
      s.score  = score;
      s.graded = true;
    });
    saveSubs(allSubs);
    return true;
  }

  function submitExam({ examId, student, answers, isLate, startedAt }) {
    const exam    = getExam(examId);
    if (!exam) return null;
    let score = 0;
    const gradedAnswers = answers.map((userAnswer, i) => {
      const q = exam.questions[i];
      const r = exam.answersAdded ? gradeOne(q, userAnswer) : { correct: null, points: 0 };
      score  += r.points;
      return { userAnswer, correct: r.correct, points: r.points };
    });
    const sub = {
      id:          's_' + Date.now() + '_' + Math.random().toString(36).slice(2,6),
      examId,
      studentId:   student.id,
      studentName: student.firstName + ' ' + student.lastName,
      email:       student.email,
      roll:        student.roll || '',
      answers:     gradedAnswers,
      score:       exam.answersAdded ? score : null,
      graded:      exam.answersAdded,
      isLate,
      submittedAt: new Date().toISOString(),
      timeTaken:   Math.round((Date.now() - startedAt) / 1000),
    };
    const all = subs(); all.push(sub); saveSubs(all);
    return sub;
  }

  /* ── GRADING ENGINE ── */
  function gradeOne(q, userAnswer) {
    if (q && q.type === 'coding') {
      if (typeof userAnswer === 'object' && userAnswer?.isCodingAns) {
        return { correct: userAnswer.correct, points: userAnswer.score };
      }
      return { correct: false, points: 0 };
    }
    if (!q || q.answer === null || q.answer === undefined || q.answer === '') return { correct: null, points: 0 };
    if (userAnswer === null || userAnswer === undefined || String(userAnswer).trim() === '') return { correct: false, points: 0 };
    switch (q.type) {
      case 'mcq':
      case 'tf':
        return userAnswer === q.answer ? { correct: true, points: q.points } : { correct: false, points: 0 };
      case 'sa':
      case 'fitb': {
        const ok = String(userAnswer).toLowerCase().trim().includes(String(q.answer).toLowerCase().trim());
        return ok ? { correct: true, points: q.points } : { correct: false, points: 0 };
      }
      case 'num': {
        const ok = Math.abs(parseFloat(userAnswer) - parseFloat(q.answer)) <= (parseFloat(q.tolerance) || 0.001);
        return ok ? { correct: true, points: q.points } : { correct: false, points: 0 };
      }
      case 'long':
        return { correct: null, points: 0 };
      default:
        return { correct: false, points: 0 };
    }
  }

  /* ── EXAM LINK ── */
  function examLink(examId) {
    const exam = getExam(examId);
    const base = window.location.href.replace(/[^/]*$/, '');
    return base + (exam && exam.isCoding ? 'qh2-coding-exam.html#' : 'qh2-exam.html#') + examId;
  }

  /* ── EXPORT PUBLIC API ── */
  return {
    /* data */
    users, exams, subs, session, ejsCfg,
    saveUsers, saveExams, saveSubs, saveEjs,
    /* auth */
    register, login, setSession, clearSession,
    /* exam ops */
    getExam, myExams, mySubs, examSubs,
    isExpired, publishExam, updateExamAnswers, submitExam,
    /* grading */
    gradeOne,
    /* utils */
    examLink,
  };
})();
