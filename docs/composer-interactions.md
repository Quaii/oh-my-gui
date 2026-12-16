# Composer interactions in Oh My GUI

Use [ZCode’s desktop components](https://github.com/zai-org/ZCode/tree/82a618d4/packages/ui/src) as the starting point for composer interactions. Compare where the component lives, which part scrolls, what happens to the draft, and what each click or keystroke sends. Keep Pi responsible for the available actions and their scope.

This comparison covers source code at ZCode revision `82a618d4`. The measurements describe layout rules. The Windows build still needs a hands-on review.

## Questions and approvals

| Detail | ZCode | Oh My GUI 0.2 |
| --- | --- | --- |
| Placement | [SessionPane](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/SessionPane.tsx#L6850) puts requests in the bottom dock with the composer and queue. Its [active conversation layout](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/conversationLayout.ts#L2) uses `max-w-6xl`. | The transcript, card and input share a 72rem maximum content width in an active chat. The empty chat retains its 752px composer. The draft stays editable. |
| Height | [Questions](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/ElicitationDialog.tsx#L964) cap the card at the smaller of 72% of viewport height and 42rem. The [permission component](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/PermissionDialog.tsx#L893) uses that cap for its bounded workflow variant. | Previously the cap was 45% or 24rem with a separate 9% scrolling title. Questions, approvals, extension prompts and plans now share the larger limit. The card shrinks to leave room for the draft. |
| Spacing | 16px corners, 12px padding, 12px between sections, 4px between options. | Same spacing. The cards use a shadow and theme surface without a permanent outline. Keyboard focus stays visible. |
| Approval preview | [PermissionDialog](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/PermissionDialog.tsx#L917) shows a short heading, reason and tool-specific preview. | A verified operation shows its icon, action and target on one expandable row. Opening it reveals the working directory and full input. Unknown operations, alternate working directories and oversized targets start expanded. |
| Controls | The shared [button sizes](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/components/ui/button.tsx#L32) give large actions a 32px height and small icon buttons 20px. | Match the rendered sizes in the card footer and page controls regardless of the app’s standard button presets. |
| Options | [Numbered rows and checkboxes](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/ElicitationDialog.tsx#L763) with inline descriptions and a final write-in row. | Rows have 12px horizontal and 8px vertical padding, a 20px number column or 16px checkbox. Descriptions move below labels on narrow cards. |
| Long text | A question scrolls with the choices. Primary actions sit below the scroll area. | The title, preview and choices share a scroll area. The footer stays visible. Typed replies grow to five lines before scrolling. |

### What sends a response

- **A single question** sends the selected choice immediately. A typed answer or multiple selections use the footer. A recommendation is a hint and starts unselected.
- **A set of questions** advances on a single choice. Header arrows let the user inspect another question without answering. Pi requires an answer to every question, so the final review shows omissions and lets the user reopen any answer. Only **Send answers** submits the set.
- **Concurrent requests** have a separate request pager. Each request keeps its own answers, feedback, deadline and response ID while switching within the same chat. A response resolves only that ID.
- **Approvals** start without a decision. Show the action and available reason, keep the full input available, and ask for confirmation. Show the chat-wide option only when the runtime can remember the exact call. Feedback denies the action and sends the correction to Pi.
- **Keyboard controls** apply inside the card. Arrow keys move between options, digits select numbered rows, and Space toggles a checkbox. Escape collapses the card and preserves the answer. Explicit dismissal cancels a question. Sign-in, protected inputs and project trust keep their separate dialogs.

## Plan review

ZCode routes a proposed plan through [V4InteractionDialogs](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/V4InteractionDialogs.tsx#L474). The [question component](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/ElicitationDialog.tsx#L558) treats approval as an explicit action. ZCode can also open a [separate plan reader](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/app-shell/PlanDetailSidePane.tsx#L62).

| Detail | Previous Oh My GUI | Updated [plan review](../web/src/components/PlanReview.tsx) |
| --- | --- | --- |
| Reading | A generic extension panel grouped the instructions, numbered list and feedback field in one scrolling region. | The question card shows a review badge, proposal title and step count. The title and numbered steps scroll together. Keep the decision rows below them. Short windows let the entire card scroll with a sticky footer. |
| Decision | Three footer buttons competed for space, including a disabled revision action. | Choose **Approve** or **Approve & start** to begin work. Typing feedback disables approval and changes the primary action to **Request changes**. Enter sends written feedback. Shift+Enter inserts a line break. |
| Dismissal | Exiting used the ordinary message delivery path. | Escape folds the card and retains feedback. **Exit plan mode** ends planning and pauses local drafts. A failed review delivery stays out of the follow-up queue. |
| Scope | Queued work could disable review while a new prompt cleared the proposal. | Every decision is tied to the live chat and current proposal. Queued work waits. Read-only chats can request revisions or exit. Approval never changes tool permissions. |

Pi supplies a title and up to 20 steps through [submit_plan](../server/src/plan.ts). Keeping those steps in the card lets the user review them without opening a second pane.

## Tasks

ZCode contains two different task lists. The older [TodoPanel](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/TodoPanel.tsx#L43) shows unfinished work and disappears at completion. The current [V4 status panel](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/ConversationStatusPanel.tsx#L1504) keeps a completed count and opens a popover. Oh My GUI follows the latter.

| Detail | ZCode V4 | Updated [composer status](../web/src/components/ComposerStatus.tsx) |
| --- | --- | --- |
| Closed | A [32px rounded button](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/ConversationStatusPanel.tsx#L270) carries a 16px icon, state and fraction. | Same dimensions, with the current task available on hover. The count survives completion. Opening tasks leaves the transcript and draft in place. |
| Open | [20rem popover](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/ConversationStatusPanel.tsx#L342) above the button, 12px corners, 8px padding and a 60% viewport height cap. | Same dimensions with Radix collision handling. The files and summary buttons use the same interaction and wider readers. Only one opens at a time. |
| List | [Rows](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/ConversationStatusPanel.tsx#L574) have a 32px minimum height, 8px gap and wrapped labels. Opening reveals the active item. | The list shows all tasks in Pi order with completed text crossed out. It initially scrolls to the active or next pending item, then respects manual scrolling. Motion stops when the turn stops. |

## Editing a message

ZCode’s [edit bar](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/composer-edit-mode/ComposerEditBar.tsx#L49) identifies the target inside the composer. Oh My GUI offers **Edit in composer** alongside **Edit in place** on a sent message. The composer keeps ordinary drafts and attachments separate from the edit. Cancel or Escape restores the draft. Resending uses Pi’s conversation tree and leaves workspace files in place. Editing a queued message saves it in its existing position.

## Queued messages

ZCode [mounts the queue](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/SessionPane.tsx#L6583) separately from the status buttons. Previously, Oh My GUI put the queue inside a shared disclosure. Opening another report could hide the drafts.

| Detail | ZCode V4 | Updated [queued messages](../web/src/components/QueuedMessages.tsx) |
| --- | --- | --- |
| Panel | [Full-width strip](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/ConversationQueuePanel.tsx#L439) with 16px upper corners, 4px inset and a 28px overlap behind the input. | Same geometry directly above the input. The edit bar sits inside the composer so the panel stays attached. A bounded list scrolls through longer queues. |
| Row | [Rounded rows](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/ConversationQueuePanel.tsx#L230) place the handle at left and actions at right. Attachments have their own line. | Rows are at least 40px high with 12px corners and 2px separation. Image names sit below the message. Drag the handle or focus it and use Up and Down. |
| Editing | An edit lock replaces conflicting actions with a shortcut back to the editor. | The editor retains the ordinary draft. **Editing** returns focus to the selected draft. Saving, canceling, and delivery use the original chat. Editing pauses automatic delivery. |
| Delivery | ZCode can dispatch a queued item immediately and handles queue locks across editors. | **Steer turn** uses Pi steering for eligible messages during a live stream. Local drafts can be edited. Pi only reports a count once it accepts messages. A stopped or recovered queue requires **Resume**. |
| Pending decisions | ZCode separates the queue from the input when a request blocks work. | The queue folds to a count below the pending request. It can still be inspected. [Delivery checks](../web/src/lib/composer-queue.ts) recheck the original chat before sending, including background chats. |

The [ZCode composer](https://github.com/zai-org/ZCode/blob/82a618d4/packages/ui/src/v4/ConversationComposer.tsx#L2197) distinguishes sending from enqueueing. In Oh My GUI, Enter and the primary button queue follow-ups while Pi is working, awaiting a reply or processing earlier messages. With a draft present, Stop moves beside the queue button. A busy rejection before dispatch can safely rejoin the queue with its original delivery ID. Uncertain delivery pauses the queue for review.

## Implementation

The [dialog host](../web/src/components/Dialogs.tsx) routes requests and owns delivery and deadlines. The [request card](../web/src/components/ComposerRequest.tsx) owns answers and permission choices. The [shared panel](../web/src/components/ComposerPanel.tsx) handles native extension prompts. The [composer](../web/src/components/Composer.tsx) arranges the status buttons, plan, pending requests, queue and editable draft.
