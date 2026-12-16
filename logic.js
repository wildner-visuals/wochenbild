/* Reine Rechenlogik: Serien, Abzeichen, Datumsanzeige. */
(function () {
  // weeks: Wochennummern mit Foto. Die laufende Woche darf noch offen sein, ohne die Serie zu beenden.
  function streaks(weeks, currentWeek) {
    const set = new Set(weeks);
    let best = 0, run = 0;
    for (let w = 0; w <= currentWeek; w++) {
      run = set.has(w) ? run + 1 : 0;
      best = Math.max(best, run);
    }
    let current = 0;
    for (let w = set.has(currentWeek) ? currentWeek : currentWeek - 1; w >= 0 && set.has(w); w--) current++;
    return { current, best, total: set.size };
  }

  const BADGES = [
    { weeks: 1, name: 'Erster Auslöser' },
    { weeks: 3, name: 'Warmgeknipst' },
    { weeks: 5, name: 'Dranbleiber' },
    { weeks: 10, name: 'Zehnerfilm' },
    { weeks: 25, name: 'Halbes Jahr im Blick' },
    { weeks: 50, name: 'Goldenes Auge' },
    { weeks: 100, name: 'Legende' }
  ];

  // "2026-11-23" + Woche -> "23. bis 29. November" oder "30. November bis 6. Dezember"
  function weekRange(firstWeek, week) {
    const [y, m, d] = firstWeek.split('-').map(Number);
    const day = off => new Date(Date.UTC(y, m - 1, d + week * 7 + off)), a = day(0), b = day(6);
    const fmt = (x, month) => x.toLocaleDateString('de-DE', { day: 'numeric', ...(month ? { month: 'long' } : {}), timeZone: 'UTC' });
    const same = a.getUTCMonth() === b.getUTCMonth();
    return (same ? a.getUTCDate() + '.' : fmt(a, true)) + ' bis ' + fmt(b, true);
  }
  // Jahr einer Woche: das Jahr, in dem ihr Donnerstag liegt (wie bei Kalenderwochen)
  function weekYear(firstWeek, week) {
    const [y, m, d] = firstWeek.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + week * 7 + 3)).getUTCFullYear();
  }

  function remaining(ms) {
    if (ms <= 0) return 'Neue Aufgabe ist da';
    const min = Math.floor(ms / 60000), days = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60);
    if (days > 0) return `noch ${days} ${days === 1 ? 'Tag' : 'Tage'} ${h} Std.`;
    if (h > 0) return `noch ${h} Std. ${min % 60} Min.`;
    return `noch ${Math.max(1, min)} Min.`;
  }

  window.WB = { streaks, BADGES, weekRange, weekYear, remaining };
})();
