import { MODES } from './engine.js';
import { freshQuestions, TYPES } from './mastery.js';

export const AUTO_PRACTICE_MODE = 'auto';
export const PRACTICE_MODES = Object.freeze(['terminology', 'reading', 'instructions', 'independent', 'review']);

export function isValidPracticeMode(mode) {
  return mode === AUTO_PRACTICE_MODE || PRACTICE_MODES.includes(mode);
}

export function practiceModeLabel(mode, row = null) {
  if (!mode || mode === AUTO_PRACTICE_MODE) {
    return row?.route?.name ? `Recommended (${row.route.name})` : 'Recommended (auto)';
  }
  return MODES[mode] || 'Targeted review';
}

function modeOrderForGap(gap) {
  if (gap === 'Language Gap' || gap === 'Dual Gap') {
    return ['terminology', 'review', 'reading', 'instructions', 'independent'];
  }
  return ['review', 'independent', 'reading', 'instructions', 'terminology'];
}

export function availablePracticeModes(course, attempts, conceptId) {
  if (!course || !conceptId) return [];
  return PRACTICE_MODES.map(mode => {
    const items = freshQuestions(course, attempts, conceptId, q => q.mode === mode);
    return { mode, label: MODES[mode], count: items.length };
  }).filter(entry => entry.count > 0);
}

export function selectLearnPractice(course, attempts, row, requestedMode = AUTO_PRACTICE_MODE) {
  const mode = isValidPracticeMode(requestedMode) ? requestedMode : AUTO_PRACTICE_MODE;
  if (!course || !row) {
    return {
      items: [],
      effectiveMode: mode === AUTO_PRACTICE_MODE ? 'review' : mode,
      requestedMode: mode,
      isAuto: mode === AUTO_PRACTICE_MODE,
      alternatives: [],
    };
  }

  const allAlternatives = availablePracticeModes(course, attempts, row.id);
  if (mode !== AUTO_PRACTICE_MODE) {
    const items = freshQuestions(course, attempts, row.id, q => q.mode === mode).slice(0, 3);
    return {
      items,
      effectiveMode: mode,
      requestedMode: mode,
      isAuto: false,
      alternatives: allAlternatives.filter(entry => entry.mode !== mode),
    };
  }

  if (row.gap === 'Knowledge Gap') {
    const preferredItems = freshQuestions(
      course,
      attempts,
      row.id,
      q => q.evidenceType === TYPES.preferred && !['diagnostic', 'transfer'].includes(q.mode),
    ).slice(0, 3);
    if (preferredItems.length) {
      return {
        items: preferredItems,
        effectiveMode: preferredItems[0].mode,
        requestedMode: AUTO_PRACTICE_MODE,
        isAuto: true,
        alternatives: allAlternatives,
      };
    }
  }

  const freshPractice = freshQuestions(
    course,
    attempts,
    row.id,
    q => !['diagnostic', 'transfer'].includes(q.mode),
  );
  const order = modeOrderForGap(row.gap);
  const ordered = freshPractice.slice().sort((a, b) => {
    const ia = order.indexOf(a.mode);
    const ib = order.indexOf(b.mode);
    return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib);
  });
  const items = ordered.slice(0, 3);
  const uniqueModes = new Set(items.map(q => q.mode));
  const effectiveMode = uniqueModes.size === 1 ? items[0].mode : (items[0]?.mode || 'review');
  return {
    items,
    effectiveMode,
    requestedMode: AUTO_PRACTICE_MODE,
    isAuto: true,
    alternatives: allAlternatives,
  };
}
