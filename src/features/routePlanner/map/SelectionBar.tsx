import { Route, X } from 'lucide-react';

/**
 * After a Radius or Lasso draw, with the Plan day panel not open (the phone's
 * Lasso button draws without opening it): how many customers the shape caught,
 * with the one thing to do next. Hidden while a draw is armed or Plan day is up.
 */
export type SelectionBarProps = {
    count: number;
    onPlan: () => void;
    onClear: () => void;
};

const SelectionBar = ({ count, onPlan, onClear }: SelectionBarProps) => (
    <div className="rpv2-selbar" role="status">
        <span className="rpv2-selbar-count">{count} customer{count === 1 ? '' : 's'} selected</span>
        <button type="button" className="rpv2-selbar-go" onClick={onPlan}>
            <Route size={14} /> Plan day
        </button>
        <button type="button" className="rpv2-selbar-x" onClick={onClear} aria-label="Clear the selection" title="Clear the selection">
            <X size={16} />
        </button>
    </div>
);

export default SelectionBar;
