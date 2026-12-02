/** Service sizes developers choose from — the same list as PLANS in the gateway (app.py). */
export interface Plan { id: string; name: string; mem: number; cpu: number; fits: string }

export const PLANS: Plan[] = [
  { id: 'mikro', name: 'Mikro', mem: 128, cpu: 0.1, fits: 'Statik sayt, landing' },
  { id: 'kichik', name: 'Kichik', mem: 256, cpu: 0.25, fits: 'Telegram bot, kichik API' },
  { id: 'standart', name: 'Standart', mem: 512, cpu: 0.5, fits: 'Django, Node, Laravel sayt' },
  { id: 'orta', name: "O'rta", mem: 1024, cpu: 1, fits: "Ko'p foydalanuvchili ilova" },
  { id: 'katta', name: 'Katta', mem: 2048, cpu: 2, fits: "Og'ir ilova, ko'p worker" },
];

export const planOf = (mem: number, cpu: number) => PLANS.find((p) => p.mem === mem && Math.abs(p.cpu - cpu) < 1e-9);
export const memText = (mb: number) => (mb >= 1024 ? `${+(mb / 1024).toFixed(1)} GB` : `${mb} MB`);
