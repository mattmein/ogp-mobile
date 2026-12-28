/** Two or three choices side by side, one of them on. */
export function Switch<K extends string>(props: {
  label: string;
  options: { key: K; text: string; label?: string }[];
  value: K;
  onChange: (key: K) => void;
  class?: string;
}) {
  return (
    <div class={`switch ${props.class ?? ''}`} role="group" aria-label={props.label}>
      {props.options.map(({ key, text, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={props.value === key}
          aria-label={label}
          onClick={() => props.onChange(key)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
