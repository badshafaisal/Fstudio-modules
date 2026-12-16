from abc import ABC, abstractmethod
from typing import Any
from ..file_tools import ProjectAgentSandbox


class AiChatProvider(ABC):
    """Pluggable LLM provider interface (Gemini now; Groq/OpenRouter drop-in ready)."""

    @abstractmethod
    def run_chat(
        self,
        *,
        api_key: str,
        model: str,
        image_model: str,
        history: list[dict],
        user_message: str,
        attachments: list[str],
        agent_mode: bool,
        low_token_mode: bool = True,
        sandbox: ProjectAgentSandbox,
    ) -> dict[str, Any]:
        raise NotImplementedError
