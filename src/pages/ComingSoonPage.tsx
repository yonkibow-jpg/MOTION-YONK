import { ArrowLeft, Clock } from "lucide-react";
import { AppRoute } from "../components/Sidebar";

interface ComingSoonPageProps {
  title: string;
  description: string;
  onBack: (route: AppRoute) => void;
}

export function ComingSoonPage({
  title,
  description,
  onBack,
}: ComingSoonPageProps) {
  return (
    <div className="max-w-2xl mx-auto py-16">
      <div className="rounded-2xl bg-[#11141B] border border-white/8 p-8 space-y-5">
        <div className="w-11 h-11 rounded-xl bg-white/6 border border-white/10 flex items-center justify-center text-zinc-300">
          <Clock className="w-5 h-5" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-medium text-blue-400">Segera hadir</p>
          <h1 className="text-2xl font-semibold text-zinc-50">{title}</h1>
          <p className="text-sm text-zinc-400 leading-relaxed">{description}</p>
        </div>
        <div className="pt-2">
          <button
            type="button"
            onClick={() => onBack("story-studio")}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-white/6 text-zinc-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Story Studio</span>
          </button>
        </div>
      </div>
    </div>
  );
}
