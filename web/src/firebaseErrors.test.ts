/**
 * Callable refusals must reach the screen with their own words. Both tests
 * guard the regression of 2027-01-02, when a dependency update installed a
 * second copy of `@firebase/util` and every refusal became "Something went
 * wrong": the functions client threw its own copy's `FirebaseError`, which
 * `instanceof` against the copy imported by `firebase.ts` did not recognise.
 */
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FirebaseError } from 'firebase/app';
import type { AppError } from './firebase';

const require = createRequire(import.meta.url);

// `./firebase` initialises the SDK when it is imported, and Auth refuses to
// start without an API key. CI has no `.env`, so give it a placeholder and
// keep it off the emulators and App Check; nothing here talks to Firebase.
let toAppError: (err: unknown) => AppError;
beforeAll(async () => {
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-api-key');
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-obc');
  vi.stubEnv('VITE_FIREBASE_APPCHECK_SITE_KEY', '');
  vi.stubEnv('VITE_USE_EMULATORS', 'false');
  ({ toAppError } = await import('./firebase'));
});

describe('toAppError', () => {
  it('strips the functions/ prefix and keeps the message', () => {
    expect(toAppError(new FirebaseError('functions/failed-precondition', 'Already committed on: 2027-04-02.'))).toEqual({
      code: 'failed-precondition',
      message: 'Already committed on: 2027-04-02.',
    });
  });

  it('does the same for a FirebaseError made by another copy of the SDK', () => {
    // Same shape as the real class, but not the class `firebase.ts` imports.
    class FirebaseErrorFromAnotherCopy extends Error {
      readonly name = 'FirebaseError';
      constructor(
        readonly code: string,
        message: string,
        readonly details?: unknown,
      ) {
        super(message);
      }
    }
    const err = new FirebaseErrorFromAnotherCopy('functions/failed-precondition', 'Already committed on: 2027-04-02.', {
      reason: 'x',
    });
    expect(err instanceof FirebaseError).toBe(false);
    expect(toAppError(err)).toEqual({
      code: 'failed-precondition',
      message: 'Already committed on: 2027-04-02.',
      details: { reason: 'x' },
    });
  });

  it('passes an AppError through unchanged', () => {
    const appError = { code: 'failed-precondition', message: 'No.' };
    expect(toAppError(appError)).toBe(appError);
  });
});

describe('the installed Firebase SDK', () => {
  it('has one copy of @firebase/util, shared by the app and functions packages', () => {
    const utilSeenFrom = (pkg: string) =>
      require.resolve('@firebase/util', { paths: [dirname(require.resolve(`${pkg}/package.json`))] });
    expect(utilSeenFrom('@firebase/functions')).toBe(utilSeenFrom('@firebase/app'));
    expect(utilSeenFrom('@firebase/auth')).toBe(utilSeenFrom('@firebase/app'));
  });
});
