import { AuthError } from '../cloud/auth';
import { DriveError } from '../cloud/drive';
import { PickerError } from '../cloud/picker';
import { PlanFormatError } from '../core/plan';
import type { TextKey } from '../i18n';
import { StoreError } from '../store/db';
import { PhotoError } from './photo';

/** What the user is told. The details go to the console, not onto a phone's screen. */
export function errorKey(error: unknown): TextKey {
  if (error instanceof PlanFormatError) return 'errNotPlan';
  if (error instanceof StoreError) return error.kind === 'full' ? 'errFull' : 'errStorage';
  if (error instanceof PhotoError) return 'errPhoto';
  if (error instanceof PickerError) return 'errPicker';
  if (error instanceof AuthError) return error.kind === 'denied' ? 'errDenied' : 'errSignIn';
  if (error instanceof DriveError) {
    if (error.kind === 'offline') return 'errOffline';
    if (error.kind === 'auth') return 'errSignIn';
    if (error.kind === 'notFound') return 'gone';
    if (error.kind === 'corrupt') return 'errNotPlan';
  }
  return 'errGeneric';
}
