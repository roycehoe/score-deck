"""Shows the desk inside a T3 Code thread. A local MCP server that speaks newline-delimited JSON-RPC on stdio.

open_desk builds a folder's page and hands it to the thread. The page calls nothing back, because T3 asks its user to
confirm each call a page makes. Quote talks to paster.py instead.
"""

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "desk")]
import build  # noqa: E402
import paster  # noqa: E402

LIMIT = 5 * 1024 * 1024  # T3 refuses a larger page
RATES = [44, 40, 36, 32, 28, 24, 20, 16, 12]
BUILT = paster.BUILT
CURRENT = BUILT / "current.txt"
DESK = "ui://score-desk/desk.html"
MIME = "text/html;profile=mcp-app"


TOOL = {
    "name": "open_desk",
    "description": "Show the score desk in this thread, to play a string quartet beside the recording it was made from. "
    "Its user presses Quote to write a time, a bar and a version in their message box. Open it again after changing the folder.",
    "inputSchema": {
        "type": "object",
        "properties": {"folder": {"type": "string", "description": "The absolute path of a folder that holds recording.mp3, a MusicXML file for each version, and timing.csv. docs/folder.md in the score-desk repo describes it."}},
        "required": ["folder"],
    },
    "_meta": {"ui": {"resourceUri": DESK, "visibility": ["model", "app"]}},
}


def text(value):
    return {"content": [{"type": "text", "text": value}]}


def page_data(html):
    start = html.index('id="data">') + 10
    return json.loads(html[start : html.index("</script>", start)])


def open_desk(folder):
    # A fresh run each time, so a server that has been up for a while still builds with the current code.
    run = subprocess.run([sys.executable, str(Path(__file__).resolve()), folder], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if run.returncode:
        raise ValueError(run.stderr.strip().splitlines()[-1])
    page, *notices = json.loads(run.stdout)
    CURRENT.write_text(page)
    data = page_data(Path(page).read_text())
    return text("\n".join([f"The desk is open on {data['title']}, {data['editions'][-1]['label']}.", *notices]))


def build_once(folder):
    """Build one folder's page and print where it is, with what its reader should know."""
    try:
        file, notices = build.built(folder, BUILT, LIMIT, RATES)
    except build.Refused as error:
        sys.exit(str(error))
    print(json.dumps([str(file), *notices]))


def desk_page():
    """The page of the folder opened last."""
    if not CURRENT.exists():
        raise ValueError("Call open_desk first")
    return Path(CURRENT.read_text()).read_text()


def desk_resource():
    """The page, joined to the paster where one can run. Without it, the page asks for the paste by hand."""
    html, at = desk_page(), None
    try:
        at = paster.address()
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"Quote only copies: {error}", file=sys.stderr)
    if not at:
        return {"uri": DESK, "mimeType": MIME, "text": html}
    ui = {"csp": {"connectDomains": [at.rpartition("/")[0]]}}
    return {"uri": DESK, "mimeType": MIME, "text": html.replace('id="quote"', f'id="quote" data-at="{at}"', 1), "_meta": {"ui": ui}}


def handle(method, params):
    if method == "initialize":
        return {
            "protocolVersion": params.get("protocolVersion", "2025-06-18"),
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "score-desk", "version": "0.1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        if params["name"] != "open_desk":
            raise ValueError(f"Unknown tool: {params['name']}")
        return open_desk(**params.get("arguments") or {})
    if method == "resources/list":
        return {"resources": [{"uri": DESK, "name": "desk.html", "mimeType": MIME}]}
    if method == "resources/read":
        if params.get("uri") != DESK:
            raise ValueError("Unknown resource")
        return {"contents": [desk_resource()]}
    raise LookupError(method)


def main():
    for line in sys.stdin:
        if not line.strip():
            continue
        request = json.loads(line)
        if "id" not in request:
            continue
        reply = {"jsonrpc": "2.0", "id": request["id"]}
        try:
            reply["result"] = handle(request.get("method"), request.get("params") or {})
        except LookupError as error:
            reply["error"] = {"code": -32601, "message": f"Method not found: {error}"}
        except Exception as error:
            reply["error"] = {"code": -32000, "message": str(error)}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        build_once(sys.argv[1])
    else:
        main()
