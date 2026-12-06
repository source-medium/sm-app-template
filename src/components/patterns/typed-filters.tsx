"use client";

import { useReportNavigation } from "@/components/shell/report-navigation";

/**
 * Typed fields that apply together, by their own submit button or Enter in one
 * of them. Like a SelectFilter's choice, they change only their own URL keys,
 * as typed, over the applied report (an empty field removes its key), so a draft
 * in another control neither travels with them nor blocks them. The fields and
 * the button stay in the report form, which a submission before scripts load
 * sends whole.
 */
// Its click and Enter handlers are what apply the fields, so callers cannot replace them.
export function TypedFilters({ children, ...props }: Omit<React.ComponentProps<"div">, "onClick" | "onKeyDown">) {
  const { navigate } = useReportNavigation();
  function apply(event: React.SyntheticEvent<HTMLDivElement>) {
    event.preventDefault();
    const fields = [...event.currentTarget.querySelectorAll("input")].filter(
      (field) => field.name && field.type !== "hidden" && !field.disabled,
    );
    const invalid = fields.find((field) => !field.checkValidity());
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    navigate(Object.fromEntries(fields.map((field) => [field.name, field.value || null])));
  }
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- it hears its own fields' Enter and its button's click; they stay the controls
    <div
      {...props}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button")?.type === "submit") apply(event);
      }}
      onKeyDown={(event) => {
        // Safari ends an IME composition with an Enter whose isComposing is false but whose keyCode is 229.
        const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
        if (event.key === "Enter" && !composing && event.target instanceof HTMLInputElement) apply(event);
      }}
    >
      {children}
    </div>
  );
}
