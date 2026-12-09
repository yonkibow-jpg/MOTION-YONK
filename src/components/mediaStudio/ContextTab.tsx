import { DIRECTOR_STYLES } from "../../config/styles";

interface ContextTabProps {
  notes: string;
  directorStyleId: string;
  onChangeNotes: (notes: string) => void;
  onChangeDirectorStyle: (styleId: string) => void;
}

export function ContextTab({
  notes,
  directorStyleId,
  onChangeNotes,
  onChangeDirectorStyle,
}: ContextTabProps) {
  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-50">
            Konteks & Panduan Kreatif
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Catatan ini selalu dibaca oleh agen chat di setiap giliran agar karakter, nada suara merek, dan aturan visual tetap terjaga.
          </p>
        </div>

        <textarea
          rows={5}
          value={notes}
          onChange={(e) => onChangeNotes(e.target.value)}
          placeholder="Contoh:&#10;- Karakter utama: Dira (perempuan 25 tahun, jaket denim biru, ramah).&#10;- Nada suara merek: santai, jujur, tidak berlebihan.&#10;- Jangan gunakan latar terlalu gelap."
          className="w-full rounded-xl bg-[#090B0F] border border-white/10 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 leading-relaxed"
        />
      </div>

      <div className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-zinc-50">
              Preset gaya sutradara (10 pilihan)
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Memilih preset akan menempelkan kalimat gayanya ke semua gambar dan video yang dibuat agen.
            </p>
          </div>
          {directorStyleId && (
            <button
              type="button"
              onClick={() => onChangeDirectorStyle("")}
              className="text-xs text-zinc-400 hover:text-zinc-200 px-2.5 py-1 rounded bg-white/6"
            >
              Reset gaya
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {DIRECTOR_STYLES.map((preset) => {
            const active = preset.id === directorStyleId;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangeDirectorStyle(preset.id)}
                className={`text-left p-3.5 rounded-xl border transition-colors ${
                  active
                    ? "bg-blue-600/15 border-blue-500/60 text-zinc-50"
                    : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{preset.name}</span>
                  {active && (
                    <span className="text-xs font-medium text-blue-400">
                      Aktif
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
