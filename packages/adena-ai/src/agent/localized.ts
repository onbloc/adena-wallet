/** Fixed replies follow the user's language: Korean when the text has Hangul, English otherwise. */
export const localized = (userText: string, english: string, korean: string) =>
  /[\uac00-\ud7a3]/u.test(userText) ? korean : english;

/**
 * Added to a refused transaction request written in a script that is neither Latin nor Hangul: only
 * English and Korean wording is read as an action, so rephrasing in the same language cannot help.
 * Latin-script languages cannot be told from English here, and get the plain reply.
 */
export const languageNote = (userText: string) =>
  !/[\uac00-\ud7a3]/u.test(userText) && /(?![\p{Script=Latin}\p{Script=Hangul}])\p{L}/u.test(userText)
    ? ' Transactions can only be prepared from requests written in English or Korean.' : '';

/** A bare agreement to the question just asked: it carries no new request. */
export const bareConfirmation = /^(?:yes|yeah|yep|ok(?:ay)?|sure|네|예|응|맞아|맞아요)[.!]*$/iu;
