/**
 * Identificação local do dispositivo e do utilizador responsável pelos registos.
 * Até existir autenticação (Fase 5), o nome é declarado pelo utilizador e guardado neste dispositivo.
 */
import { scoped } from '../../store/account';

const DEVICE_KEY = 'roadmeasure.deviceId';
const USER_KEY = scoped('roadmeasure.userName');

export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function userName(): string {
  return localStorage.getItem(USER_KEY) ?? '';
}

export function setUserName(name: string) {
  localStorage.setItem(USER_KEY, name.trim());
}
