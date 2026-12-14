/**
 * Interface language (English / Uzbek / Russian). Strings are keyed by their English text, so a missing
 * translation falls back to readable English and new screens can be written in English first.
 */
import { getPrefs, usePrefs, type Lang } from './store';
import { RU_SOCIAL, UZ_SOCIAL } from './i18n.social';
import { RU_UI, UZ_UI } from './i18n.ui';
import { RU_PROJECT, UZ_PROJECT } from './i18n.project';
import { RU_METRICS, UZ_METRICS } from './i18n.metrics';

const UZ: Record<string, string> = {
  Projects: 'Loyihalar', Templates: 'Shablonlar', Activity: 'Faoliyat', Usage: 'Resurslar', People: 'Odamlar', Databases: 'Ma’lumotlar bazalari',
  Volumes: 'Disklar', Domains: 'Domenlar', 'Cron jobs': 'Rejali ishlar', New: 'Yangi', 'Search projects...': 'Loyihalarni qidiring...',
  'Search projects, services, commands': 'Loyiha, servis yoki buyruq qidiring', 'Back to projects': 'Loyihalarga qaytish', 'Sort By': 'Saralash',
  'Recent Activity': 'So‘nggi faollik', Name: 'Nomi', 'Date Created': 'Yaratilgan sana', 'Good morning': 'Xayrli tong', 'Good afternoon': 'Xayrli kun',
  'Good evening': 'Xayrli kech', 'Good night': 'Xayrli tun', 'services online': 'servis ishlayapti', 'deploys in 24h': 'deploy 24 soatda', databases: 'baza',
  'need attention': 'e’tibor kerak', 'Account settings': 'Hisob sozlamalari', 'Sign out': 'Chiqish', Profile: 'Profil', Appearance: 'Ko‘rinish',
  Notifications: 'Bildirishnomalar', Devices: 'Qurilmalar', 'API tokens': 'API tokenlar', MCP: 'MCP', GitHub: 'GitHub', Workspace: 'Ish maydoni',
  Theme: 'Mavzu', Dark: 'Qorong‘i', Light: 'Yorug‘', Density: 'Zichlik', Comfortable: 'Keng', Compact: 'Ixcham', Interface: 'Interfeys', Language: 'Til',
  Cancel: 'Bekor qilish', Delete: 'O‘chirish', Save: 'Saqlash', Deploy: 'Deploy', Discard: 'Bekor qilish', Online: 'Ishlayapti', Failed: 'Xato',
  'Keyboard shortcuts': 'Tezkor tugmalar', Search: 'Qidirish', 'Command palette': 'Buyruqlar paneli', 'Sign in': 'Kirish', 'Continue with GitHub': 'GitHub bilan davom etish',
  Members: 'A’zolar', Logs: 'Loglar', Settings: 'Sozlamalar', Observability: 'Kuzatuv', Architecture: 'Arxitektura', Variables: 'O‘zgaruvchilar',
  Deployments: 'Deploylar', Metrics: 'Ko‘rsatkichlar', Console: 'Konsol', 'Ask your administrator': 'Administratorga murojaat qiling',
  'Working starters that deploy in one click. No repository needed.': 'Bir bosishda ishga tushadigan tayyor loyihalar. Repo shart emas.',
  'Deploy template': 'Shablonni joylash',
  'The whole server, live. Staff have no share limit.': 'Butun server, jonli. Xodimlar uchun ulush cheklovi yo‘q.',
  'Current use across your projects. No billing; limits come from your administrator.': 'Loyihalaringiz hozirgi sarfi. To‘lov yo‘q; cheklovlarni administrator belgilaydi.',
  'Limits set by admin': 'Cheklovlar admin tomonidan', Server: 'Server', 'No limit': 'Cheklovsiz', of: 'dan', Memory: 'Xotira', Disk: 'Disk',
  'last 7 days': 'so‘nggi 7 kun', 'Collecting data…': 'Ma’lumot yig‘ilmoqda…', 'Memory by project': 'Loyihalar bo‘yicha xotira', services: 'servis',
  'Busiest services': 'Eng band servislar', live: 'jonli', 'Nothing running yet.': 'Hali hech narsa ishlamayapti.', Service: 'Servis',
};
const RU: Record<string, string> = {
  Projects: 'Проекты', Templates: 'Шаблоны', Activity: 'Активность', Usage: 'Ресурсы', People: 'Люди', Databases: 'Базы данных', Volumes: 'Диски',
  Domains: 'Домены', 'Cron jobs': 'Задачи по расписанию', New: 'Создать', 'Search projects...': 'Поиск проектов...',
  'Search projects, services, commands': 'Поиск проектов, сервисов, команд', 'Back to projects': 'Назад к проектам', 'Sort By': 'Сортировка',
  'Recent Activity': 'Недавняя активность', Name: 'Имя', 'Date Created': 'Дата создания', 'Good morning': 'Доброе утро', 'Good afternoon': 'Добрый день',
  'Good evening': 'Добрый вечер', 'Good night': 'Доброй ночи', 'services online': 'сервисов работает', 'deploys in 24h': 'деплоев за 24 ч', databases: 'баз данных',
  'need attention': 'требуют внимания', 'Account settings': 'Настройки аккаунта', 'Sign out': 'Выйти', Profile: 'Профиль', Appearance: 'Внешний вид',
  Notifications: 'Уведомления', Devices: 'Устройства', 'API tokens': 'API-токены', MCP: 'MCP', GitHub: 'GitHub', Workspace: 'Рабочее пространство',
  Theme: 'Тема', Dark: 'Тёмная', Light: 'Светлая', Density: 'Плотность', Comfortable: 'Обычная', Compact: 'Компактная', Interface: 'Интерфейс', Language: 'Язык',
  Cancel: 'Отмена', Delete: 'Удалить', Save: 'Сохранить', Deploy: 'Деплой', Discard: 'Отменить', Online: 'Работает', Failed: 'Ошибка',
  'Keyboard shortcuts': 'Горячие клавиши', Search: 'Поиск', 'Command palette': 'Палитра команд', 'Sign in': 'Вход', 'Continue with GitHub': 'Продолжить через GitHub',
  Members: 'Участники', Logs: 'Логи', Settings: 'Настройки', Observability: 'Наблюдаемость', Architecture: 'Архитектура', Variables: 'Переменные',
  Deployments: 'Деплои', Metrics: 'Метрики', Console: 'Консоль', 'Ask your administrator': 'Обратитесь к администратору',
};
const DICT: Record<Lang, Record<string, string>> = { en: {}, uz: { ...UZ_PROJECT, ...UZ_UI, ...UZ_SOCIAL, ...UZ }, ru: { ...RU_PROJECT, ...RU_UI, ...RU_SOCIAL, ...RU } };
const DICT: Record<Lang, Record<string, string>> = { en: {}, uz: { ...UZ_SOCIAL, ...UZ_METRICS, ...UZ }, ru: { ...RU_SOCIAL, ...RU_METRICS, ...RU } };

export const translate = (lang: Lang, s: string) => DICT[lang][s] ?? s;
/** For code outside components (modals, menus, toasts): translates with the language chosen right now. */
export const tx = (s: string) => translate(getPrefs().lang, s);
/** A sentence with values: `tf('Deleted **{0}**', name)`. The key keeps `{0}`, `{1}` so each language can put the value where it belongs. */
export const tf = (s: string, ...v: (string | number)[]) => tx(s).replace(/\{(\d)\}/g, (_, i: string) => String(v[+i] ?? ''));
export function useT() {
  const { lang } = usePrefs();
  return (s: string) => translate(lang, s);
}
export const LANGS: [Lang, string][] = [['en', 'English'], ['uz', 'O‘zbekcha'], ['ru', 'Русский']];
