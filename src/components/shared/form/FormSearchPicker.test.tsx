// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FormSearchPicker } from './FormControls';

const options = [
    { value: '', label: 'Every category · 1574' },
    { value: 'gas', label: 'Gas · 50' },
    { value: 'meals', label: 'Meals And Entertainment · 71' }
];

beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = (onChange = vi.fn()) => {
    render(<FormSearchPicker id="cat" value="" onChange={onChange} options={options} sheetTitle="Category" searchPlaceholder="Search categories" keepInForm />);
    fireEvent.click(screen.getByRole('button', { name: /Every category/ }));
    return onChange;
};

describe('FormSearchPicker clear button', () => {
    it('is hidden until something is typed, then one tap empties the search and brings every option back', () => {
        open();
        expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
        fireEvent.change(screen.getByPlaceholderText('Search categories'), { target: { value: 'meal' } });
        expect(screen.queryByRole('option', { name: /^Gas/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect((screen.getByPlaceholderText('Search categories') as HTMLInputElement).value).toBe('');
        expect(screen.getByRole('option', { name: /^Gas/ })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    });

    it('narrows to a match and picks it', () => {
        const onChange = open();
        fireEvent.change(screen.getByPlaceholderText('Search categories'), { target: { value: 'meal' } });
        fireEvent.click(screen.getByRole('option', { name: /Meals And Entertainment/ }));
        expect(onChange).toHaveBeenCalledWith('meals');
    });
});
