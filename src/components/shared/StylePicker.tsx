import { VisualStyleOption } from "../../config/styles";

interface StylePickerProps {
  label?: string;
  options: VisualStyleOption[];
  selectedId: string;
  onChange: (id: string) => void;
}

export function StylePicker({
  label = "Gaya visual",
  options,
  selectedId,
  onChange,
}: StylePickerProps) {
  return (
    <div>
      {label && (
        <label className="block text-sm font-medium text-zinc-200 mb-2.5">
          {label}
        </label>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {options.map((style) => {
          const active = style.id === selectedId;
          return (
            <button
              key={style.id}
              type="button"
              onClick={() => onChange(style.id)}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                active
                  ? "bg-blue-600/12 border-blue-500/60 text-zinc-50"
                  : "bg-[#11141B] border-white/8 text-zinc-300 hover:border-white/18 hover:bg-[#151922]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold truncate">{style.name}</span>
                {active && (
                  <span className="text-xs font-medium text-blue-400 shrink-0">
                    Dipilih
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed line-clamp-2">
                {style.description}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
