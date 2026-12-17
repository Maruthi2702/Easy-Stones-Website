import { describe, it, expect } from 'vitest';
import { statementFileKey, statementDownloadName, isImportId, STATEMENT_FILE_KEY_PREFIX } from './statementFile.ts';

describe('statement file rules', () => {
  it('keeps the file under the private prefix, named by the upload', () => {
    expect(STATEMENT_FILE_KEY_PREFIX).toBe('private/CardStatements/');
    expect(statementFileKey('abc123')).toBe('private/CardStatements/abc123.xlsx');
  });

  it('accepts only ids that can be ours', () => {
    expect(isImportId('a1b2_c-3')).toBe(true);
    for (const bad of ['', '../x', 'a/b', 'a b', 'x'.repeat(65), 12, null, undefined]) expect(isImportId(bad)).toBe(false);
  });

  it('names the download after the upload’s file, always .xlsx', () => {
    expect(statementDownloadName('Amex activity Nov.xlsx', 'amex')).toBe('Amex activity Nov.xlsx');
    expect(statementDownloadName('REPORT.XLSX', 'amex')).toBe('REPORT.XLSX');
    expect(statementDownloadName('Encore Nov.xls', 'encore')).toBe('Encore Nov.xlsx');
    expect(statementDownloadName('no extension', 'amex')).toBe('no extension.xlsx');
  });

  it('cleans what a file system or header would mind, and falls back to the bank’s name', () => {
    expect(statementDownloadName('..\\..\\a/b:c*d?.xlsx', 'amex')).toBe('-..-a-b-c-d-.xlsx');
    expect(statementDownloadName('line\nbreak\u0000.xlsx', 'amex')).toBe('linebreak.xlsx');
    expect(statementDownloadName('x'.repeat(300), 'amex')).toHaveLength(125);
    expect(statementDownloadName('', 'amex')).toBe('Amex statement.xlsx');
    expect(statementDownloadName(undefined, 'encore')).toBe('Encore statement.xlsx');
    expect(statementDownloadName('...', 'encore')).toBe('Encore statement.xlsx');
  });
});
