/** Fixed replies follow the user's language: Korean when the text has Hangul, English otherwise. */
export const localized = (userText: string, english: string, korean: string) =>
  /[\uac00-\ud7a3]/u.test(userText) ? korean : english;

/** A bare agreement to the question just asked: it carries no new request. */
export const bareConfirmation = /^(?:yes|yeah|yep|ok(?:ay)?|sure|네|예|응|맞아|맞아요)[.!]*$/iu;
