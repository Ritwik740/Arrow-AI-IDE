from groq import Groq
import os
import logging
import json

logger = logging.getLogger(__name__)

# Client reads from GROQ_API_KEY environment variable
# We'll initialize it lazily to handle missing keys gracefully
_client = None
MODELS_TO_TRY = ["llama-3.3-70b-versatile", "mixtral-8x7b-32768", "llama-3.1-8b-instant"]

def _get_client():
    """Get or create Groq client, checking for API key"""
    global _client
    if _client is None:
        api_key = os.getenv("GROQ_API_KEY")
        if not api_key:
            raise ValueError("GROQ_API_KEY environment variable is not set. Please add it to your .env file.")
        _client = Groq(api_key=api_key)
    return _client

def _build_prompt(instruction, language, code, context=None):
    """Build prompt with optional multi-file context"""
    prompt_parts = ["You are an expert software developer."]
    
    if context and context.get("files"):
        prompt_parts.append("\nProject Context:")
        for file_path, file_content in context["files"].items():
            prompt_parts.append(f"\n--- File: {file_path} ---")
            prompt_parts.append(file_content[:2000])  # Limit context size
            prompt_parts.append("---")
    
    prompt_parts.append(f"\nLanguage: {language}")
    prompt_parts.append(f"\nInstruction:\n{instruction}")
    
    if code:
        prompt_parts.append(f"\nCurrent Code:\n{code}")
    
    prompt_parts.append("\nIf the instruction asks to modify code, return ONLY the updated code.")
    prompt_parts.append("Otherwise, explain clearly.")
    
    return "\n".join(prompt_parts)

def ask_gemini(instruction, language, code="", context=None):
    """
    Use Groq AI to help with code instructions.
    """
    try:
        client = _get_client()
        prompt = _build_prompt(instruction, language, code, context)
        
        response = None
        last_error = None
        
        for model_name in MODELS_TO_TRY:
            try:
                response = client.chat.completions.create(
                    model=model_name,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0.7,
                    max_tokens=4096
                )
                break
            except Exception as e:
                last_error = e
                logger.warning(f"Model {model_name} failed: {e}")
                continue
        
        if response is None:
            error_msg = str(last_error) if last_error else "All models failed"
            raise Exception(error_msg)
        
        if not response.choices or len(response.choices) == 0:
            raise Exception("Empty response from AI model")
        
        content = response.choices[0].message.content
        if not content:
            raise Exception("No content in AI response")
        
        return content.strip()
    except ValueError as e:
        # API key missing
        logger.error(f"Configuration error: {e}", exc_info=True)
        raise  # Re-raise ValueError so backend can return proper error
    except Exception as e:
        logger.error(f"Groq API error: {e}", exc_info=True)
        return f"Error: {str(e)}"

def ask_gemini_streaming(instruction, language, code="", context=None, chat_id=None):
    """
    Stream AI responses as they generate.
    """
    try:
        client = _get_client()
        prompt = _build_prompt(instruction, language, code, context)
        
        last_error = None
        for model_name in MODELS_TO_TRY:
            try:
                stream = client.chat.completions.create(
                    model=model_name,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0.7,
                    max_tokens=4096,
                    stream=True
                )
                
                for chunk in stream:
                    if chunk.choices and len(chunk.choices) > 0:
                        delta = chunk.choices[0].delta
                        if delta and delta.content:
                            content = delta.content
                            yield f"data: {json.dumps({'content': content})}\n\n"
                
                yield "data: [DONE]\n\n"
                return
            except Exception as e:
                last_error = e
                logger.warning(f"Model {model_name} failed: {e}")
                continue
        
        error_msg = str(last_error) if last_error else "All models failed"
        yield f"data: {json.dumps({'error': error_msg})}\n\n"
    except ValueError as e:
        # API key missing
        logger.error(f"Configuration error: {e}", exc_info=True)
        yield f"data: {json.dumps({'error': str(e)})}\n\n"
    except Exception as e:
        logger.error(f"Groq API streaming error: {e}", exc_info=True)
        yield f"data: {json.dumps({'error': str(e)})}\n\n"

def ask_gemini_with_context(instruction, context, language="python"):
    """
    Use Groq AI with full project context (multiple files).
    """
    return ask_gemini(instruction, language, code="", context=context)