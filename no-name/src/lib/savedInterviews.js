// a copy of the running interview in localStorage, so a reload, a dropped connection or an expired login never loses
// what was said. Interviewer.jsx writes it during the call; it is removed once the server has scored the interview.
import { api } from './api';

const PREFIX = 'playthingai.interview.';

// item: { interviewId, userId, jobTitle, transcript, durationSeconds }
export function saveInterview(item) {
  try {
    localStorage.setItem(PREFIX + item.interviewId, JSON.stringify(item));
  } catch {
    // storage is blocked or full: the interview still works, it just isn't backed up
  }
}

export function removeSavedInterview(interviewId) {
  try {
    localStorage.removeItem(PREFIX + interviewId);
  } catch {
    // nothing was saved
  }
}

// only this user's: a shared computer can hold someone else's.
export function savedInterviews(userId) {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => JSON.parse(localStorage.getItem(key)))
      .filter((item) => item?.userId === userId && item.transcript?.length);
  } catch {
    return [];
  }
}

// sends the transcript to be saved and scored. the copy stays when trying again could still work.
export async function completeInterview({ interviewId, transcript, durationSeconds }) {
  try {
    const data = await api(`/api/interviews/${interviewId}/complete`, { method: 'POST', body: { transcript, durationSeconds } });
    removeSavedInterview(interviewId);
    return data;
  } catch (err) {
    // 400, 404 and 409 (already scored, or ended) can never succeed later.
    if ([400, 404, 409].includes(err.status)) removeSavedInterview(interviewId);
    throw err;
  }
}
