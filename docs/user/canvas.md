# Canvas cards

At Comfortable chat width on web and desktop, a thread shows its canvas behind the turns. Any right panel tab can sit on that canvas as a card: a file, Files, a browser tab, a terminal, Diff, a pull request, Linked pull requests, a device or a side chat. A card is the same view the panel shows, with its full header, so you can read a rendered README beside another file's preview above a browser, all at once.

## Put a tab on the canvas

- **From the panel.** Right-click a tab and choose **Place on canvas**. The card lands beside the latest turn.
- **From empty canvas.** Right-click an empty spot to get the same new tabs the panel offers. The card opens with its corner where you clicked. A new terminal, browser tab or side chat starts for the card; a device card opens on the device picker. **Canvas options…** at the bottom opens the canvas's own menu.
- **From a reply.** Right-click a file link in a turn and choose **Preview in canvas**. The card lands beside that turn.
- **From the agent.** Ask an agent to put a file, Files, a browser tab, a terminal, Diff, a pull request, Linked pull requests, a chat or a device on the canvas and it places the same live card, beside its reply. A file card can also show a file outside the project by its full path.
- **From the sidebar.** Right-click any other thread and choose **Place on canvas** to put its chat on the canvas you have open, at a free spot in view. Its card is titled with the thread's name, and only a side chat of the open thread offers **Bring back** and delete there.

## Use a card

Drag a card by its outline to move it, pull a corner to resize it, and delete or undo it like any other shape. Double-click a block of an agent's note card to edit its Markdown in place; clicking away, `Escape` or `mod+s` saves it. The agent sees your edited text with your next message. Cards stay live at every zoom. A card scrolled far off screen shows only its name until you come back to it, and so does the seventh live card and beyond.

Navigating inside a card changes that card, not the panel: opening a file from a Files card shows the file there, and a new terminal from a terminal card opens as its own card beside it. A browser tab, terminal, side chat or device shows in one place at a time on each screen. While the panel or the floating player shows it, its card says so and offers **Show here**.

A side chat or any other chat placed on the canvas draws on this canvas too. Ask it for a drawing and the drawing appears beside its card. Its drawings move with its card, and a piece you drag away keeps following the card from where you put it.

Each chat has its own colour, shown as a stripe along the top of its card. When an agent draws, its cursor glides in that colour from its chat to the new drawing, trailed by a few fading copies of itself. Each new piece first shows as a soft patch in the chat's colour, the pieces then appear one by one in the order they were drawn, and each is briefly outlined. With reduced motion turned on, drawings simply appear.

A chat card shows the chat's state at the top: working, with how long it has been working, waiting for your approval or answer, idle, or failed. While the chat works and its composer is out of view, **Stop** there ends the turn.

While any chat on the canvas is working or waiting, a strip in the lower left shows a dot in each such chat's colour and a count such as "2 working · 1 waiting". Click a dot to go to that chat's card, or to the latest turn for the thread itself.

While a browser card's tab is open, T3 Code keeps a screenshot each time a page settles and every 30 seconds after. When the tab closes, the card becomes a recording: step through the screenshots with the arrows or the slider, and open any page from its link. Over a browser or device card, the wheel pans the canvas until you click into the page. Everyone in the thread sees the same cards. Two people editing one file in different cards can overwrite each other, and the rendered or raw file view follows your panel setting.

## Live pages on the canvas

An agent can put a page on the canvas whose data it keeps updating, such as a board of components moving from research to completed. The card changes in place as the agent or its helpers report progress; it does not reload. When an update matters, the agent can bring the card beside the latest turn so you see it. See [Live pages](html-renders.md#live-pages).

## Cite something on the canvas

Right-click a shape, note or card and choose **Cite** at the top of the menu. The composer gets a citation of it, quoting its text, its label or the card's name, and you can add a comment. Clicking the citation later pans the canvas back to it.

## Workspace canvases

A workspace canvas is a canvas of its own that belongs to a project rather than to one thread. It has no turns down the middle: it is open space where any number of chats sit as **chat pins** beside files, terminals, browser tabs, notes, drawings and live pages.

- **Create one.** Use **+** beside **Canvases** at the top of the sidebar, or right-click a project and choose **New canvas**. With several projects in view, **+** asks which project the canvas belongs to. A new canvas is named after its project; click its title at the top of the canvas to rename it.
- **Rename or delete one.** Right-click a canvas in the sidebar, or use its **…** button, which also works on touch screens. Deleting a canvas removes the board and closes the terminals and browser tabs opened on it. The chats pinned to it are kept as ordinary threads. Deleting a project also deletes its canvases.
- **Add chats.** **New chat** at the top of the canvas, **New chat** from a right-click on empty space, or **+** beside **Pinned Chats** in the sidebar starts a chat on the canvas. Right-click any thread in the sidebar and choose **Place on canvas** to pin an existing chat. Each chat works on its own, hears the notes and drawings nearest its pin, and draws beside its pin.
- **Focus a chat.** Click a chat pin, or its entry in the sidebar, to focus it. The focused pin has a ring in its chat's colour, and **Cite** on anything on the canvas quotes into that chat. Until you pick one, the first pin is focused.
- **Frames.** **Frame** at the top of the canvas, **New frame** from a right-click, or **+** beside **Frames** in the sidebar adds a named zone. Rename a frame from its label on the canvas.
- **Find your way.** While a canvas is open, the sidebar lists its pinned chats, each with its colour and whether it is working, waiting or idle, and its frames. Click a chat to glide to its pin, or a frame to fit the view to it. **Zoom to fit** shows everything on the canvas.

A pinned chat's diffs open as a diff card beside it, and running a command from one of its replies opens a terminal card beside it. A diff card on a workspace canvas shows the focused chat's changes.

Workspace canvases are available on web and desktop. A server that does not support them shows none, and opening a canvas link there says canvases are unavailable.
