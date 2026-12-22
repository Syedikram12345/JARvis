'use strict';

const FOCUS_MINUTES = 25;
const FOCUS_REMINDER = 'Study Mode: your 25-minute focus session is complete.';
const QUIZ = [
  ['The processor needs a piece of data almost every second. Why put it in cache rather than fetch it from the SSD each time?', 'Cache is much faster and closer to the processor. Keeping frequently used data there reduces waiting.'],
  ['Your work is in RAM when the power goes out. Why can a copy saved to an SSD still be there when you restart?', 'RAM is volatile and loses its contents without power. An SSD is non-volatile.'],
  ['You copy a file from one folder to another. What operating-system function makes that possible?', 'File management. The operating system organizes files, directories, and storage and provides operations such as copy.'],
  ['What is the binary form of decimal thirteen?', 'One one zero one. The place values eight, four, and one add up to thirteen.'],
  ['Two computers in the same lab need to exchange files. What does a network switch do for them?', 'It connects devices on the same local network and forwards frames toward the intended device.'],
  ['Your phone can reach your home printer but nothing on the internet. What job does a router normally do here?', 'It forwards packets between networks, such as your home network and your internet provider’s network.'],
  ['In the address https://example.com/notes, which part identifies the domain, and which part identifies the page?', 'Example dot com is the domain. Slash notes is the path. The entire address is the URL.'],
  ['A browser knows the name of a website but needs its IP address. What service does it use?', 'DNS, or Domain Name System. It resolves the domain name to an IP address.'],
];

const commands = new Map([
  ['start study mode', 'start'], ['start a study session', 'start'], ['stop study mode', 'stop'],
  ['stop study session', 'stop'], ['study status', 'status'], ['study mode status', 'status'],
  ['open study notes', 'notes'], ['start quiz', 'quiz'], ['start study quiz', 'quiz'],
  ['start computer fundamentals quiz', 'quiz'], ['next question', 'next'],
  ['show answer', 'answer'], ['show the answer', 'answer'],
  ['stop quiz', 'stopQuiz'], ['end quiz', 'stopQuiz'],
]);

function createStudyMode({ reminders, now = () => new Date(), canOpenNotes = async () => false }) {
  let focus = null;
  let quizIndex = -1;
  let serial = Promise.resolve();

  function reply(message) { return { message }; }

  async function syncFocus() {
    if (typeof reminders.list !== 'function') return;
    const items = await reminders.list();
    focus = items.find(item => item.task === FOCUS_REMINDER) || null;
  }

  function timeLeft() {
    if (!focus) return 0;
    return Math.max(0, Math.ceil((focus.dueAt - Number(now())) / 60_000));
  }

  function question() {
    return reply(`Question ${quizIndex + 1} of ${QUIZ.length}. ${QUIZ[quizIndex][0]} Say “show answer” to check.`);
  }

  async function run(command) {
    if (command === 'routine') {
      const focusResult = await run('start');
      const quiz = await run('quiz');
      return { ...focusResult, message: focusResult.message + ' ' + quiz.message };
    }
    if (command === 'quiz') {
      quizIndex = 0;
      return question();
    }
    if (command === 'answer' || command === 'next' || command === 'stopQuiz') {
      if (quizIndex < 0) return reply('There’s no quiz running. Say “start quiz” to begin Computer Fundamentals.');
      if (command === 'answer') return reply(`Answer: ${QUIZ[quizIndex][1]} Say “next question” when you’re ready.`);
      if (command === 'stopQuiz' || ++quizIndex >= QUIZ.length) {
        quizIndex = -1;
        return reply(command === 'stopQuiz' ? 'Quiz stopped.' : 'That was the last question. Say “start quiz” to go again.');
      }
      return question();
    }
    if (command === 'notes') {
      try {
        if (!await canOpenNotes()) return reply('No local study notes yet. Use “take a note” to save one first.');
        return { message: 'I can open your local study notes. Confirm to open them.', action: { type: 'openStudyNotes', label: 'Open local study notes' } };
      } catch {
        return reply('I couldn’t check whether your study notes are available.');
      }
    }

    try {
      await syncFocus();
      const minutes = timeLeft();
      const remaining = `${minutes} minute${minutes === 1 ? '' : 's'} left.`;
      if (command === 'status') {
        return reply(minutes ? `Study Mode is running. ${remaining}` : 'No study timer is running. Say “start study mode” to begin.');
      }
      if (command === 'stop') {
        if (!focus) return reply('No study timer is running.');
        const stopped = await reminders.cancel(focus.id);
        focus = null;
        return reply(stopped ? 'Study timer stopped.' : 'No study timer is running.');
      }
      if (minutes) return reply(`Study Mode is already running. ${remaining}`);
      // A missed notification must not block a new explicitly requested session.
      if (focus) await reminders.cancel(focus.id);
      focus = await reminders.add(FOCUS_REMINDER, Number(now()) + FOCUS_MINUTES * 60_000);
      // Notes are optional, but opening them still requires a fresh confirmation.
      let hasNotes = false;
      try { hasNotes = await canOpenNotes(); } catch {}
      if (hasNotes) return {
        message: 'Your 25-minute focus timer is running. Confirm to open your notes, or say “start quiz” to practice Computer Fundamentals.',
        action: { type: 'openStudyNotes', label: 'Open local study notes' },
      };
      return reply('Your 25-minute focus timer is running. Say “open study notes” for notes or “start quiz” for Computer Fundamentals.');
    } catch {
      return reply('I couldn’t update the local study timer. Check that JARVIS can access its reminders and try again.');
    }
  }

  return {
    execute(text) {
      if (typeof text !== 'string') return Promise.resolve(null);
      const normalized = text.trim().toLowerCase().replace(/[.!?]+$/, '').trim().replace(/\s+/g, ' ');
      const command = /^(?:start|begin) (?:my )?exam prep$/.test(normalized) ? 'routine' : commands.get(normalized);
      if (!command) return Promise.resolve(null);
      const operation = serial.then(() => run(command));
      serial = operation.catch(() => {});
      return operation;
    },
  };
}

module.exports = { createStudyMode };
