"use client";

import { Button } from "@workspace/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Loader2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import {
	checkNewMapName,
	newMapNameMessage,
	type MapNameEntry,
} from "./map-name";

/**
 * The New map dialog: a name field checked against the listed maps the way
 * the C2 folds names, and the C2's own refusal kept inside the dialog.
 *
 * Create is never a `DialogClose`: the dialog closes only when the parent's
 * `onCreate` reports success, so a refused name leaves the operator's input
 * where it was. The form lives inside `DialogContent`, which unmounts when
 * the dialog closes, so every open starts from an empty field.
 *
 * @param props.open - Whether the dialog is open.
 * @param props.onOpenChange - Open state changes (Cancel, Escape, the X).
 * @param props.maps - The maps the registry lists, for the name check.
 * @param props.onCreate - Create the map; resolves to null on success (the
 *   parent closes the dialog) or the message to show on a refusal.
 */
export function NewMapDialog(props: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	maps: readonly MapNameEntry[];
	onCreate: (name: string) => Promise<string | null>;
}) {
	return (
		<Dialog open={props.open} onOpenChange={props.onOpenChange}>
			<DialogContent aria-describedby={undefined}>
				<NewMapForm
					maps={props.maps}
					onCreate={props.onCreate}
					onCancel={() => props.onOpenChange(false)}
				/>
			</DialogContent>
		</Dialog>
	);
}

/** The dialog's body; mounted per open, so its state starts fresh. */
function NewMapForm(props: {
	maps: readonly MapNameEntry[];
	onCreate: (name: string) => Promise<string | null>;
	onCancel: () => void;
}) {
	const inputId = useId();
	const messageId = useId();
	const [name, setName] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [refusal, setRefusal] = useState<string | null>(null);

	const check = checkNewMapName(name, props.maps);
	const message = refusal ?? newMapNameMessage(check);

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!check.ok || submitting) return;
		setSubmitting(true);
		setRefusal(null);
		const error = await props.onCreate(check.name);
		setSubmitting(false);
		if (error) setRefusal(error);
	};

	return (
		<form className="grid gap-4" onSubmit={(e) => void submit(e)}>
			<DialogHeader>
				<DialogTitle>New map</DialogTitle>
			</DialogHeader>
			<div className="grid gap-2">
				<Label htmlFor={inputId}>Name</Label>
				<Input
					id={inputId}
					autoFocus
					autoComplete="off"
					className="any-pointer-coarse:min-h-11"
					value={name}
					aria-invalid={message ? true : undefined}
					aria-describedby={message ? messageId : undefined}
					onChange={(e) => {
						setName(e.target.value);
						setRefusal(null);
					}}
				/>
				{message && (
					<p
						id={messageId}
						role="alert"
						className="text-sm text-destructive"
					>
						{message}
					</p>
				)}
			</div>
			<DialogFooter>
				<Button
					type="button"
					variant="outline"
					className="any-pointer-coarse:min-h-11"
					onClick={props.onCancel}
				>
					Cancel
				</Button>
				<Button
					type="submit"
					className="any-pointer-coarse:min-h-11"
					disabled={!check.ok || submitting}
				>
					{submitting && <Loader2 className="animate-spin" />}
					Create
				</Button>
			</DialogFooter>
		</form>
	);
}
