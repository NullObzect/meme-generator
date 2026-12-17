import { m } from "#/paraglide/messages";
import { getLocale, locales, setLocale } from "#/paraglide/runtime";

export default function LocaleSwitcher() {
	return (
		<select
			aria-label={m.language_label()}
			value={getLocale()}
			onChange={(e) => setLocale(e.target.value as (typeof locales)[number])}
			className="tool appearance-none px-2 text-center"
		>
			{locales.map((l) => (
				<option key={l} value={l}>
					{l.toUpperCase()}
				</option>
			))}
		</select>
	);
}
