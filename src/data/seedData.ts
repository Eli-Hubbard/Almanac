import { AlmanacState, CalendarEvent, ClassFile, Course, EmailMessage, NoteItem, TaskItem } from '../types';
import { addDays, dayOfWeekFromKey, todayKey, uid } from '../lib/date';
import { analyzeInbox } from '../agents/inboxAgent';
import { syncCardsWithNotes } from '../lib/studyEngine';

export function buildSeedState(): AlmanacState {
  const today = todayKey();
  const tomorrow = addDays(today, 1);
  const plus2 = addDays(today, 2);
  const plus3 = addDays(today, 3);
  const plus4 = addDays(today, 4);
  const minus1 = addDays(today, -1);

  const courses: Course[] = [
    {
      id: 'c_calc',
      code: 'CALC 240',
      name: 'Multivariable Calculus',
      instructor: 'Dr. Henrik Lindholm',
      room: 'Science 214',
      days: [1, 3, 5],
      startMin: 570, // 9:30 AM
      endMin: 635, // 10:35 AM
    },
    {
      id: 'c_hist',
      code: 'HIST 212',
      name: 'Modern European History',
      instructor: 'Prof. Nadia Okafor',
      room: 'Halloran 108',
      days: [2, 4],
      startMin: 660, // 11:00 AM
      endMin: 735, // 12:15 PM
    },
    {
      id: 'c_bio',
      code: 'BIO 180',
      name: 'Cell Biology & Lab',
      instructor: 'Dr. Priya Patel',
      room: 'Life Sci 302',
      days: [1, 3],
      startMin: 810, // 1:30 PM
      endMin: 900, // 3:00 PM
    },
    {
      id: 'c_eng',
      code: 'ENG 155',
      name: 'Rhetoric & Essay Craft',
      instructor: 'Prof. Sam Gallagher',
      room: 'Bates 12',
      days: [2, 4],
      startMin: 840, // 2:00 PM
      endMin: 915, // 3:15 PM
    },
    {
      id: 'c_cs',
      code: 'CS 104',
      name: 'Data Structures',
      instructor: 'Dr. Mei-Ling Zhou',
      room: 'Eng Hall 110',
      days: [1, 3, 5],
      startMin: 690, // 11:30 AM
      endMin: 740, // 12:20 PM
    },
  ];

  // Expand recurring course meetings across -3..+10 days
  const events: CalendarEvent[] = [];
  for (let offset = -2; offset <= 10; offset++) {
    const dk = addDays(today, offset);
    const wd = dayOfWeekFromKey(dk);
    for (const c of courses) {
      if (c.days.includes(wd)) {
        // Avoid duplicating the regular Calc lecture on the Quiz day (plus3)
        if (c.id === 'c_calc' && dk === plus3) continue;
        events.push({
          id: `ev_${c.id}_${dk}`,
          title: `${c.code} · ${c.name}`,
          date: dk,
          startMin: c.startMin,
          endMin: c.endMin,
          category: 'class',
          courseId: c.id,
          location: c.room,
          source: 'recurring',
        });
      }
    }
    // Extracurricular: Cross-country / Track on Mon/Wed/Fri 4:00-5:30 PM, Robotics Tue/Thu 4:00-5:15 PM
    if ([1, 3, 5].includes(wd)) {
      events.push({
        id: `ev_track_${dk}`,
        title: 'Intramural Track Practice',
        date: dk,
        startMin: 960,
        endMin: 1050,
        category: 'extracurricular',
        location: 'West Fieldhouse',
        source: 'recurring',
      });
    }
    if ([2, 4].includes(wd)) {
      events.push({
        id: `ev_robotics_${dk}`,
        title: 'Robotics Club Build',
        date: dk,
        startMin: 960,
        endMin: 1035,
        category: 'extracurricular',
        location: 'Maker Lab B04',
        source: 'recurring',
      });
    }
  }

  // Add concrete study blocks, office hours, and upcoming exam
  events.push(
    {
      id: 'ev_today_lab_prep',
      title: 'BIO 180 · Prep microscopy slides',
      date: today,
      startMin: 585,
      endMin: 635,
      category: 'study',
      courseId: 'c_bio',
      location: 'Library 3F Quiet',
      source: 'agent',
    },
    {
      id: 'ev_today_free',
      title: 'Free time · Walk & dinner',
      date: today,
      startMin: 1170,
      endMin: 1260,
      category: 'free',
      notes: 'Phone on silent.',
      source: 'manual',
    },
    {
      id: 'ev_tom_oh',
      title: 'CALC 240 · Office Hours',
      date: tomorrow,
      startMin: 810,
      endMin: 855,
      category: 'personal',
      courseId: 'c_calc',
      location: 'Science 220',
      source: 'manual',
    },
    {
      id: 'ev_exam_calc',
      title: 'CALC 240 · Problem Set 8 & Quiz',
      date: plus3,
      startMin: 570,
      endMin: 645,
      category: 'exam',
      courseId: 'c_calc',
      location: 'Science 214',
      notes: 'Stokes’ Theorem & line integrals. Bring formula card.',
      source: 'manual',
    }
  );

  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600000).toISOString();

  const rawEmails: EmailMessage[] = [
    {
      id: 'em_1',
      from: 'Dr. Priya Patel',
      fromEmail: 'p.patel@university.edu',
      role: 'professor',
      subject: 'Lab partner confirmation for Thursday microscopy session',
      body: `Hi Alex,\n\nWe are finalizing bench assignments for Thursday's Cell Biology lab (2:00 PM to 3:30 PM in Life Sci 302). Could you please confirm whether you are still pairing with Maya Chen by tomorrow at 5:00 PM?\n\nAlso remember to bring your printed staining protocol and safety goggles.\n\nBest,\nDr. Patel`,
      receivedAt: hoursAgo(2),
      courseId: 'c_bio',
      unread: true,
    },
    {
      id: 'em_2',
      from: 'Marcus Reyes',
      fromEmail: 'm.reyes@university.edu',
      role: 'classmate',
      subject: 'Robotics Club — parts order & Thursday demo slides',
      body: `Hey Alex,\n\nI'm ordering the servo mounts tonight so they arrive before the demo. Can you send over the updated chassis weight number and let me know if you can present slides 4–6 on Thursday at 4:15 PM in Maker Lab B04?\n\nThanks,\nMarcus`,
      receivedAt: hoursAgo(5),
      unread: true,
    },
    {
      id: 'em_3',
      from: 'Elena Torres (Advisor)',
      fromEmail: 'e.torres@university.edu',
      role: 'advisor',
      subject: 'Spring registration hold — 15-minute check-in',
      body: `Hi Alex,\n\nYour spring course cart looks strong, but I still need to clear your advising hold before Friday. Are you free tomorrow at 10:00 AM or 1:00 PM for a quick check-in in Advising Room 112?\n\nPlease reply with whichever slot works best so I can lock it in.\n\nWarmly,\nElena`,
      receivedAt: hoursAgo(11),
      unread: true,
    },
    {
      id: 'em_4',
      from: 'Prof. Nadia Okafor',
      fromEmail: 'n.okafor@university.edu',
      role: 'professor',
      subject: 'HIST 212 — Primary source packet posted + deadline note',
      body: `Hello everyone,\n\nI uploaded the 1919 Paris Peace Conference packet to the course downloads folder. Please read pages 1–18 before our next seminar discussion. Note that the short response essay is due Friday at 11:59 PM (not Thursday as listed on the old draft syllabus).\n\nNo reply needed—see you in Halloran 108.`,
      receivedAt: hoursAgo(19),
      courseId: 'c_hist',
      unread: false,
    },
    {
      id: 'em_5',
      from: 'Dr. Henrik Lindholm',
      fromEmail: 'h.lindholm@university.edu',
      role: 'professor',
      subject: 'CALC 240 — Room change for Friday quiz review',
      body: `Class,\n\nFriday's optional quiz review session is moving from Science 214 to Science 105 due to projector repairs. We'll walk through three line-integral problems from Problem Set 8 and keep the second half open for questions.\n\nBring any questions from the homework sheet.`,
      receivedAt: hoursAgo(27),
      courseId: 'c_calc',
      unread: false,
    },
    {
      id: 'em_6',
      from: 'Campus Digest',
      fromEmail: 'noreply-digest@university.edu',
      role: 'newsletter',
      subject: 'This week on campus: extended library hours & print credits',
      body: `Extended quiet floor hours begin this week: the Main Library 3F Reading Room stays open until midnight Mon–Thu. All students also receive 250 bonus print pages loaded automatically to your ID card.\n\nUnsubscribe anytime in your campus portal.`,
      receivedAt: hoursAgo(38),
      unread: false,
    },
  ];

  const emails = analyzeInbox(rawEmails, courses);

  const tasks: TaskItem[] = [
    {
      id: 't_1',
      title: 'Confirm lab partner with Dr. Patel',
      courseId: 'c_bio',
      dueDate: tomorrow,
      estMinutes: 15,
      priority: 'high',
      status: 'todo',
      sourceEmailId: 'em_1',
      subtasks: [],
      createdAt: hoursAgo(2),
    },
    {
      id: 't_2',
      title: 'Finish Problem Set 8 (Stokes’ Theorem)',
      courseId: 'c_calc',
      dueDate: plus2,
      estMinutes: 90,
      priority: 'high',
      status: 'in_progress',
      notes: 'Questions 4 and 7 take the longest—check orientation of surface normal.',
      subtasks: [
        { id: 'st_1', title: 'Problems 1–3 (line integrals)', done: true },
        { id: 'st_2', title: 'Problems 4–6 (curl & flux)', done: false },
        { id: 'st_3', title: 'Problem 7 + scan PDF', done: false },
      ],
      createdAt: hoursAgo(24),
    },
    {
      id: 't_3',
      title: 'Read 1919 Paris Peace Conference packet (pp. 1–18)',
      courseId: 'c_hist',
      dueDate: today,
      estMinutes: 45,
      priority: 'high',
      status: 'todo',
      subtasks: [],
      createdAt: hoursAgo(18),
    },
    {
      id: 't_4',
      title: 'Outline HIST 212 response essay',
      courseId: 'c_hist',
      dueDate: plus3,
      estMinutes: 60,
      priority: 'normal',
      status: 'todo',
      subtasks: [
        { id: 'st_4', title: 'Pick two primary quotes', done: false },
        { id: 'st_5', title: 'Draft thesis paragraph', done: false },
      ],
      createdAt: hoursAgo(16),
    },
    {
      id: 't_5',
      title: 'Send chassis weight & slide note to Marcus',
      dueDate: today,
      estMinutes: 20,
      priority: 'normal',
      status: 'todo',
      sourceEmailId: 'em_2',
      subtasks: [],
      createdAt: hoursAgo(5),
    },
    {
      id: 't_6',
      title: 'Refactor binary heap lab tests',
      courseId: 'c_cs',
      dueDate: plus4,
      estMinutes: 75,
      priority: 'normal',
      status: 'waiting',
      notes: 'Waiting on test fixture CSV from lab TA.',
      subtasks: [],
      createdAt: hoursAgo(40),
    },
    {
      id: 't_7',
      title: 'Revise ENG 155 opening anecdote',
      courseId: 'c_eng',
      dueDate: plus2,
      estMinutes: 40,
      priority: 'low',
      status: 'todo',
      subtasks: [],
      createdAt: hoursAgo(50),
    },
    {
      id: 't_8',
      title: 'Submit BIO 180 pre-lab quiz',
      courseId: 'c_bio',
      dueDate: minus1,
      estMinutes: 20,
      priority: 'high',
      status: 'done',
      subtasks: [],
      createdAt: hoursAgo(72),
    },
    {
      id: 't_9',
      title: 'Return textbook rental reminder check',
      dueDate: plus4,
      estMinutes: 15,
      priority: 'low',
      status: 'done',
      subtasks: [],
      createdAt: hoursAgo(80),
    },
  ];

  const notes: NoteItem[] = [
    {
      id: 'n_1',
      title: 'CALC 240 — Stokes’ Theorem Cheat Sheet',
      courseId: 'c_calc',
      folderPath: 'School/CALC 240',
      pinned: true,
      tags: ['exam', 'formulas'],
      updatedAt: hoursAgo(4),
      summary: [
        'Covers: Core Identity · Orientation Rule · Common Traps',
        'Line integral around closed boundary C equals surface flux of curl(F) across S.',
        'Use the right-hand rule: thumb along normal vector n, fingers curl along positive boundary C.',
      ],
      content: `# Core Identity

Connects the circulation around a closed boundary curve **C** to the flux of the curl across the surface **S**:

$$
\\oint_C \\mathbf{F} \\cdot d\\mathbf{r} = \\iint_S (\\nabla \\times \\mathbf{F}) \\cdot d\\mathbf{S}
$$

## Orientation Rule

- Thumb points along the chosen unit normal $\\mathbf{n}$.
- Fingers curl in the positive direction along $C$.
- If the curve runs clockwise when viewed from above, negate the normal.

> Always check whether the problem asks for *upward* or *outward* orientation before integrating.

## Quick Theorem Reference

| Theorem | Relation | Dimension |
| --- | --- | --- |
| Fundamental (Line) | $\\int_C \\nabla f \\cdot d\\mathbf{r} = f(B) - f(A)$ | 1D in 2D/3D |
| Green's | $\\oint_C \\mathbf{F} \\cdot d\\mathbf{r} = \\iint_D \\left(\\frac{\\partial Q}{\\partial x} - \\frac{\\partial P}{\\partial y}\\right) dA$ | 2D |
| Stokes' | $\\oint_C \\mathbf{F} \\cdot d\\mathbf{r} = \\iint_S (\\nabla \\times \\mathbf{F}) \\cdot d\\mathbf{S}$ | 2D surface in 3D |
| Divergence | $\\iint_{\\partial E} \\mathbf{F} \\cdot d\\mathbf{S} = \\iiint_E (\\nabla \\cdot \\mathbf{F})\\,dV$ | 3D volume |

---

## Common Traps

- [ ] Practice converting paraboloid boundary into polar coordinates
- [ ] Review Problem Set 8 #7 before Friday's quiz
- Don't forget the Jacobian factor $r$ when switching $dA = r\\,dr\\,d\\theta$.
- If $\\mathbf{F}$ is conservative ($\\nabla \\times \\mathbf{F} = \\mathbf{0}$), the closed integral is automatically $0$.

Related: [[Assignments Master Sheet]]
`,
    },
    {
      id: 'n_2',
      title: 'HIST 212 — Seminar Notes: 1919 Treaties',
      courseId: 'c_hist',
      folderPath: 'School/HIST 212',
      pinned: true,
      tags: ['reading', 'essay'],
      updatedAt: hoursAgo(14),
      summary: [
        'Covers: Key Tension · Primary Quotes · Essay Angle',
        'Wilson pushed self-determination; Clemenceau prioritized concrete security guarantees.',
      ],
      content: `## Key Tension

- **France (Clemenceau):** security first, Rhineland buffer, war reparations.
- **US (Wilson):** League of Nations, Fourteen Points, self-determination.
- **Britain (Lloyd George):** balance between punishing Germany and keeping European trade alive.

## Essay Angle

Compare Article 231 rhetoric against Keynes' *Economic Consequences of the Peace* (1919). Focus on short-term domestic politics rather than hindsight from the 1930s.

## Follow-ups

- [ ] Pull two direct citations from packet pages 7–11
- [ ] Need to finish thesis paragraph before Friday afternoon

Tracked on [[Assignments Master Sheet]]
`,
    },
    {
      id: 'n_3',
      title: 'BIO 180 — Fluorescence Staining Steps',
      courseId: 'c_bio',
      folderPath: 'School/BIO 180/Labs',
      pinned: false,
      tags: ['lab'],
      updatedAt: hoursAgo(30),
      content: `## Pre-Lab Bench Prep

1. Wipe slide deck and check 40× objective lens alignment.
2. Dilute DAPI stain 1:1000 in PBS buffer (keep tube wrapped in foil).
3. Incubate coverslip 8 minutes at room temperature.

- [ ] Print staining protocol sheet from Class Downloads
- [ ] Bring goggles and lab notebook Thursday

See [[Assignments Master Sheet]] for lab deadline.
`,
    },
    {
      id: 'n_4',
      title: 'Assignments Master Sheet',
      folderPath: 'Planning',
      pinned: true,
      tags: ['kanban'],
      updatedAt: hoursAgo(2),
      content: `---
kanban-plugin: board
---

## Upcoming

- [ ] Review [[CALC 240 — Stokes’ Theorem Cheat Sheet]] @{${plus2}}
- [ ] Finish [[HIST 212 — Seminar Notes: 1919 Treaties]] outline @{${plus3}}
- [ ] Prep [[BIO 180 — Fluorescence Staining Steps]] lab sheet @{${tomorrow}}

## In Progress

- [ ] Problem Set 8 (Stokes' Theorem) @{${plus2}}

## Done

**Complete**
- [x] Submit BIO 180 pre-lab quiz @{${minus1}}
`,
    },
  ];

  const files: ClassFile[] = [
    {
      id: 'f_1',
      name: 'CALC240_Problem_Set_08.md',
      courseId: 'c_calc',
      folderPath: 'School/CALC 240',
      kind: 'problem_set',
      mimeType: 'text/markdown',
      sizeBytes: 1840,
      uploadedAt: hoursAgo(9),
      pinned: true,
      hasBlob: false,
      note: 'Covers line integrals & Stokes’ Theorem. Quiz Friday pulls two similar setups.',
      generatedContent: `# CALC 240 — Problem Set 8\nInstructor: Dr. Henrik Lindholm\nDue: In class (Science 214)\n\n## Part A: Line Integrals\n1. Evaluate ∫_C (y dx + x^2 dy) along the arc from (0,0) to (1,1).\n2. Determine whether F(x,y) = (2xy, x^2 + 3y^2) is conservative. If so, find f(x,y).\n3. Compute the work done by F = (-y, x) around the circle of radius 2 centered at the origin.\n\n## Part B: Curl & Stokes' Theorem\n4. Compute ∇ × F for F = (z^2, x^2, y^2).\n5. Use Stokes' Theorem to evaluate ∮_C F · dr where S is the paraboloid z = 4 - x^2 - y^2 above z = 0.\n6. Verify Stokes' Theorem directly for the unit disk in the xy-plane.\n7. Explain physically what a nonzero z-component of curl implies for a small paddle wheel.\n`,
    },
    {
      id: 'f_2',
      name: 'HIST212_Paris_1919_Packet_Summary.md',
      courseId: 'c_hist',
      folderPath: 'School/HIST 212',
      kind: 'reading',
      mimeType: 'text/markdown',
      sizeBytes: 2210,
      uploadedAt: hoursAgo(18),
      pinned: true,
      hasBlob: false,
      note: 'Primary source excerpt guide for pp. 1–18.',
      generatedContent: `# HIST 212 — 1919 Paris Peace Conference Packet\nInstructor: Prof. Nadia Okafor\nSeminar reading: pp. 1–18\n\n## Guiding Questions\n- How did domestic voter pressure shape each delegation's demands?\n- Where did Article 231 originate, and how was it translated in Berlin?\n- What economic assumptions separated Keynes from the French treasury?\n\n## Key Dates\n- Jan 18, 1919: Conference opens in Versailles\n- May 7, 1919: Draft treaty handed to German delegation\n- Jun 28, 1919: Treaty of Versailles signed\n`,
    },
    {
      id: 'f_3',
      name: 'BIO180_Staining_Protocol_Lab06.txt',
      courseId: 'c_bio',
      folderPath: 'School/BIO 180/Labs',
      kind: 'lab',
      mimeType: 'text/plain',
      sizeBytes: 1420,
      uploadedAt: hoursAgo(26),
      pinned: true,
      hasBlob: false,
      note: 'Print before Thursday 2:00 PM lab in Life Sci 302.',
      generatedContent: `BIO 180 — LAB 06: FLUORESCENCE MICROSCOPY PROTOCOL\nLocation: Life Sci 302\nRequired: Safety goggles, closed shoes, lab notebook\n\nStep 1: Fix cells in 4% PFA for 12 minutes.\nStep 2: Wash 3x with PBS (5 minutes each).\nStep 3: Permeabilize with 0.1% Triton X-100 for 5 minutes.\nStep 4: Apply DAPI stain (1:1000) for 8 minutes, sheltered from light.\nStep 5: Mount coverslip cleanly and avoid air bubbles.\nStep 6: Record exposure time and objective magnification in notebook.\n`,
    },
    {
      id: 'f_4',
      name: 'CS104_Binary_Heaps_Slides.md',
      courseId: 'c_cs',
      folderPath: 'School/CS 104',
      kind: 'slides',
      mimeType: 'text/markdown',
      sizeBytes: 1680,
      uploadedAt: hoursAgo(44),
      pinned: false,
      hasBlob: false,
      note: 'Lecture 19 outline: array index math and heapify complexity.',
      generatedContent: `# CS 104 — Lecture 19: Binary Heaps\n\n## Array Representation (0-indexed)\n- parent(i) = floor((i - 1) / 2)\n- left(i)   = 2*i + 1\n- right(i)  = 2*i + 2\n\n## Time Complexity\n- peek():       O(1)\n- push():       O(log n)\n- pop():        O(log n)\n- build_heap(): O(n) via bottom-up sift_down\n`,
    },
    {
      id: 'f_5',
      name: 'ENG155_Essay_Rubric_Fall.txt',
      courseId: 'c_eng',
      folderPath: 'School/ENG 155',
      kind: 'syllabus',
      mimeType: 'text/plain',
      sizeBytes: 980,
      uploadedAt: hoursAgo(96),
      pinned: false,
      hasBlob: false,
      note: 'Final essay grading breakdown (40% argument, 30% evidence, 30% prose).',
      generatedContent: `ENG 155 — FINAL ESSAY RUBRIC\nLength: 1,500–1,800 words, double-spaced.\n\n1. Claim & Structure (40%): Clear central tension, logical progression.\n2. Evidence & Close Reading (30%): Specific textual grounding.\n3. Sentence Craft & Revision (30%): Direct verbs, varied cadence, zero filler.\n`,
    },
  ];

  const replyCount = emails.filter((e) => e.needsReply).length;
  const seededCards = syncCardsWithNotes([], notes).cards;

  return {
    version: 1,
    courses,
    events,
    emails,
    tasks,
    notes,
    files,
    vaultFolders: ['School', 'School/CALC 240', 'School/HIST 212', 'School/BIO 180', 'School/BIO 180/Labs', 'School/CS 104', 'School/ENG 155', 'Planning'],
    study: {
      desiredRetention: 0.9,
      cards: seededCards,
      exams: [
        {
          id: 'ex_calc_quiz',
          title: 'CALC 240 · Stokes’ Theorem Quiz',
          date: plus3,
          courseId: 'c_calc',
          folderPath: 'School/CALC 240',
          dailyCap: 35,
          pauseNew: false,
        },
      ],
      plates: [],
      grades: [
        {
          courseId: 'c_calc',
          targetGrade: 90,
          finalWeight: 25,
          categories: [
            { id: 'gc_1', name: 'Homework & Quizzes', weight: 25, earned: 92, possible: 100 },
            { id: 'gc_2', name: 'Midterm 1', weight: 25, earned: 84, possible: 100 },
            { id: 'gc_3', name: 'Midterm 2', weight: 25, earned: 88, possible: 100 },
          ],
        },
      ],
      logs: [
        { id: 'sl_1', date: addDays(today, -6), minutes: 35, cardsReviewed: 12, courseId: 'c_calc', kind: 'focus' },
        { id: 'sl_2', date: addDays(today, -5), minutes: 25, cardsReviewed: 8, courseId: 'c_hist', kind: 'cards' },
        { id: 'sl_3', date: addDays(today, -3), minutes: 45, cardsReviewed: 18, courseId: 'c_bio', kind: 'focus' },
        { id: 'sl_4', date: addDays(today, -2), minutes: 30, cardsReviewed: 14, courseId: 'c_calc', kind: 'cram' },
        { id: 'sl_5', date: minus1, minutes: 50, cardsReviewed: 20, courseId: 'c_calc', kind: 'focus' },
      ],
    },
    schedulePrefs: {
      dayStartMin: 450, // 7:30 AM
      dayEndMin: 1350, // 10:30 PM
      bufferMin: 15,
      maxBlockMin: 90,
      dailyFreeTargetMin: 90,
      lunchStartMin: 750, // 12:30 PM
      lunchEndMin: 795, // 1:15 PM
      dinnerStartMin: 1110, // 6:30 PM
      dinnerEndMin: 1155, // 7:15 PM
    },
    agentSettings: {
      notificationsEnabled: true,
      aiApiKey: '',
      aiModel: 'gemini-2.0-flash',
      studentName: 'Alex',
      termLabel: 'Fall Term',
      sprintLabel: 'Final Two Weeks',
      theme: 'light',
    },
    agentMessages: [
      {
        id: uid('msg'),
        agent: 'inbox',
        role: 'agent',
        timestamp: hoursAgo(1),
        text: `Postmaster morning sweep complete. ${replyCount} emails need your reply today: Dr. Patel (lab partner), Elena Torres (registration hold), and Marcus Reyes (robotics slides). Ask me to summarize a course or draft a reply.`,
      },
      {
        id: uid('msg'),
        agent: 'calendar',
        role: 'agent',
        timestamp: hoursAgo(1),
        text: `Timekeeper is ready to place classes, clubs, meals, homework, and quiet free time. Try: "Add debate club Wednesdays 5:30 to 7:00 PM at Halloran 202" or click Plan my day to set lunch and dinner times first.`,
      },
      {
        id: uid('msg'),
        agent: 'course',
        role: 'agent',
        timestamp: hoursAgo(1),
        text: `Archivist turns pasted syllabi, homework lists, or rough lecture notes into dated assignments with time estimates.`,
      },
    ],
    dismissedAlerts: [],
  };
}

const SAMPLE_COURSE_IDS = new Set(['c_calc', 'c_hist', 'c_bio', 'c_eng', 'c_cs']);
const SAMPLE_EMAIL_IDS = new Set(['em_1', 'em_2', 'em_3', 'em_4', 'em_5', 'em_6']);
const SAMPLE_TASK_IDS = new Set(['t_1', 't_2', 't_3', 't_4', 't_5', 't_6', 't_7', 't_8', 't_9']);
const SAMPLE_NOTE_IDS = new Set(['n_1', 'n_2', 'n_3', 'n_4']);
const SAMPLE_FILE_IDS = new Set(['f_1', 'f_2', 'f_3', 'f_4', 'f_5']);
const SAMPLE_SINGLE_EVENT_IDS = new Set(['ev_today_lab_prep', 'ev_today_free', 'ev_tom_oh', 'ev_exam_calc']);
const SAMPLE_LOG_IDS = new Set(['sl_1', 'sl_2', 'sl_3', 'sl_4', 'sl_5']);

export function isSampleEmail(id: string): boolean {
  return SAMPLE_EMAIL_IDS.has(id);
}

export function countSampleItems(state: AlmanacState): number {
  return (
    state.courses.filter((c) => SAMPLE_COURSE_IDS.has(c.id)).length +
    state.events.filter((ev) => isSampleEventId(ev.id)).length +
    state.emails.filter((em) => SAMPLE_EMAIL_IDS.has(em.id) && (em.sentReplies?.length ?? 0) === 0).length +
    state.tasks.filter((t) => SAMPLE_TASK_IDS.has(t.id)).length +
    state.notes.filter((n) => SAMPLE_NOTE_IDS.has(n.id)).length +
    state.files.filter((f) => SAMPLE_FILE_IDS.has(f.id)).length
  );
}

function isSampleEventId(id: string): boolean {
  return (
    SAMPLE_SINGLE_EVENT_IDS.has(id) ||
    /^ev_(c_calc|c_hist|c_bio|c_eng|c_cs|track|robotics)_\d{4}-\d{2}-\d{2}$/.test(id)
  );
}

export function buildEmptyState(preserve?: Partial<AlmanacState>): AlmanacState {
  const nowIso = new Date().toISOString();
  return {
    version: 1,
    courses: [],
    events: [],
    calendarFeeds: preserve?.calendarFeeds ?? [],
    emails: [],
    tasks: [],
    notes: [],
    files: [],
    vaultFolders: [],
    study: {
      desiredRetention: preserve?.study?.desiredRetention ?? 0.9,
      cards: [],
      exams: [],
      plates: [],
      grades: [],
      logs: [],
      ledgerReminderTime: preserve?.study?.ledgerReminderTime ?? '20:00',
      ledgerReminderEnabled: preserve?.study?.ledgerReminderEnabled ?? true,
    },
    schedulePrefs: preserve?.schedulePrefs ?? {
      dayStartMin: 450,
      dayEndMin: 1350,
      bufferMin: 15,
      maxBlockMin: 90,
      dailyFreeTargetMin: 90,
      lunchStartMin: 750,
      lunchEndMin: 795,
      dinnerStartMin: 1110,
      dinnerEndMin: 1155,
    },
    agentSettings: {
      notificationsEnabled: preserve?.agentSettings?.notificationsEnabled ?? true,
      aiApiKey: preserve?.agentSettings?.aiApiKey ?? '',
      aiModel: preserve?.agentSettings?.aiModel ?? 'gemini-2.0-flash',
      studentName: preserve?.agentSettings?.studentName ?? 'You',
      termLabel: preserve?.agentSettings?.termLabel ?? 'My Term',
      sprintLabel: preserve?.agentSettings?.sprintLabel ?? 'Current Focus',
      theme: preserve?.agentSettings?.theme ?? 'light',
      themePack: preserve?.agentSettings?.themePack ?? 'almanac',
      showAssistants: preserve?.agentSettings?.showAssistants ?? true,
      completedTaskPolicy: preserve?.agentSettings?.completedTaskPolicy ?? 'midnight',
    },
    agentMessages: [
      {
        id: uid('msg'),
        agent: 'inbox',
        role: 'agent',
        timestamp: nowIso,
        text: 'Postmaster is ready. Connect Gmail in Settings → Calendars or paste any email to triage it.',
      },
      {
        id: uid('msg'),
        agent: 'calendar',
        role: 'agent',
        timestamp: nowIso,
        text: 'Timekeeper is ready. Link Canvas/Google Calendar or tell me about your classes, clubs, and meal times.',
      },
      {
        id: uid('msg'),
        agent: 'course',
        role: 'agent',
        timestamp: nowIso,
        text: 'Archivist turns pasted syllabi or rough lecture notes into dated tasks and flashcards.',
      },
    ],
    dismissedAlerts: [],
  };
}

export function stripSampleData(state: AlmanacState): { next: AlmanacState; removedCount: number } {
  const courses = state.courses.filter((c) => !SAMPLE_COURSE_IDS.has(c.id));
  const events = state.events.filter((ev) => !isSampleEventId(ev.id));
  const emails = state.emails.filter((em) => !SAMPLE_EMAIL_IDS.has(em.id) || (em.sentReplies?.length ?? 0) > 0);
  const tasks = state.tasks.filter((t) => !SAMPLE_TASK_IDS.has(t.id));
  const notes = state.notes.filter((n) => !SAMPLE_NOTE_IDS.has(n.id));
  const files = state.files.filter((f) => !SAMPLE_FILE_IDS.has(f.id));
  const removedCount =
    (state.courses.length - courses.length) +
    (state.events.length - events.length) +
    (state.emails.length - emails.length) +
    (state.tasks.length - tasks.length) +
    (state.notes.length - notes.length) +
    (state.files.length - files.length);

  const study = state.study
    ? {
        ...state.study,
        cards: state.study.cards.filter((c) => !c.sourceNoteId || !SAMPLE_NOTE_IDS.has(c.sourceNoteId)),
        exams: state.study.exams.filter((ex) => ex.id !== 'ex_calc_quiz'),
        logs: state.study.logs.filter((l) => !SAMPLE_LOG_IDS.has(l.id)),
        grades: state.study.grades.filter((g) => !SAMPLE_COURSE_IDS.has(g.courseId)),
      }
    : undefined;

  return {
    next: {
      ...state,
      courses,
      events,
      emails,
      tasks,
      notes,
      files,
      study,
    },
    removedCount,
  };
}
