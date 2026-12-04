import { APICallError } from 'ai';
import { failureText } from '../failureText';

describe('failureText', () => {
  const rejected = (responseBody?: string) => new APICallError({ message: 'Bad Request', url: 'https://api.openai.com/v1/responses', requestBodyValues: {}, statusCode: 400, responseBody });

  it('names the status, the host and the body of a rejected provider call', () => {
    expect(failureText(rejected('{"error":{"message":"Unsupported parameter"}}'))).toBe('Bad Request (HTTP 400 from api.openai.com: {"error":{"message":"Unsupported parameter"}})');
  });

  it('says so when the provider sent no body, and never repeats a key', () => {
    expect(failureText(rejected())).toBe('Bad Request (HTTP 400 from api.openai.com, no body)');
    expect(failureText(rejected('Incorrect API key provided: sk-proj-abcdef123456'))).not.toContain('abcdef123456');
  });

  it('keeps the first line of any other error', () => {
    expect(failureText(new Error('boom\nstack'))).toBe('boom');
    expect(failureText('plain')).toBe('plain');
  });
});
