export default function DraftControls({ status }) {
    return <p className="text-sm text-gray-600" role="status" aria-live="polite">{status}</p>;
}
