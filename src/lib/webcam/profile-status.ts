import { writable } from 'svelte/store';
import { translateCurrent } from '../i18n/translate';
import type { StatusType } from '../../presentation/feedback.ts';

interface ProfileStatus {
  message: string;
  type: StatusType | null;
}

export const profileStatus = writable<ProfileStatus>({
  message: '',
  type: null,
});

export function showProfileStatus(message: string, type: StatusType): void {
  profileStatus.set({ message: translateCurrent(message), type });
}

export function hideProfileStatus(): void {
  profileStatus.set({ message: '', type: null });
}
