"""mem0_mcp_wrapper.py: OWN WRAPPER, NOT THE VENDOR'S MCP SERVER. Runs inside the mem0 throwaway container (stdio MCP, FastMCP).
mem0's official MCP server (mem0-mcp-server 0.2.1) needs a MEM0_API_KEY for the hosted platform, so it was not used.
This wrapper exposes the open-source library's own Memory.add / search / get_all / get / update / delete, with the library's own docstrings as tool descriptions.
Pinned by the wrapper (the agent does not choose them): user_id="team" (the library requires one id), infer=False (no LLM exists in the container, same as the scripted run)."""
import inspect
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ["MEM0_TELEMETRY"] = "False"
from mcp.server.fastmcp import FastMCP  # noqa: E402
from mem0 import Memory  # noqa: E402
from rivals_common import mem0_config  # noqa: E402

mcp = FastMCP("mem0-own-wrapper")
_m = {}


def mem():
    if "m" not in _m:
        _m["m"] = Memory.from_config(mem0_config())
    return _m["m"]


def doc(name):
    return inspect.getdoc(getattr(Memory, name))


@mcp.tool(name="add", description=doc("add"))
def add(messages: str, metadata: dict | None = None) -> dict:
    return mem().add(messages, user_id="team", metadata=metadata, infer=False)


@mcp.tool(name="search", description=doc("search"))
def search(query: str, top_k: int = 20) -> dict:
    return mem().search(query, top_k=top_k, filters={"user_id": "team"})


@mcp.tool(name="get_all", description=doc("get_all"))
def get_all(top_k: int = 20) -> dict:
    return mem().get_all(filters={"user_id": "team"}, top_k=top_k)


@mcp.tool(name="get", description=doc("get"))
def get(memory_id: str) -> dict:
    return mem().get(memory_id)


@mcp.tool(name="update", description=doc("update"))
def update(memory_id: str, text: str | None = None, metadata: dict | None = None) -> dict:
    return mem().update(memory_id, text=text, metadata=metadata)


@mcp.tool(name="delete", description=doc("delete"))
def delete(memory_id: str) -> dict:
    return mem().delete(memory_id)


if __name__ == "__main__":
    mcp.run(transport="stdio")
