"""aiogram 3 starter: a polling bot. BOT_TOKEN comes from @BotFather; REDIS_URL (optional) keeps FSM state."""
import asyncio
import logging
import os

from aiogram import Bot, Dispatcher, F
from aiogram.filters import CommandStart
from aiogram.types import Message

logging.basicConfig(level=logging.INFO)


def storage():
    url = os.environ.get("REDIS_URL")
    if not url:
        return None
    from aiogram.fsm.storage.redis import RedisStorage

    return RedisStorage.from_url(url)


dp = Dispatcher(storage=storage()) if os.environ.get("REDIS_URL") else Dispatcher()


@dp.message(CommandStart())
async def start(m: Message) -> None:
    await m.answer(f"Salom, <b>{m.from_user.full_name}</b>! Bot ITC-HOST da ishlayapti.")


@dp.message(F.text)
async def echo(m: Message) -> None:
    await m.answer(m.text)


async def main() -> None:
    token = os.environ.get("BOT_TOKEN", "").strip()
    if not token:
        raise SystemExit("BOT_TOKEN is empty: set it in the service's variables (from @BotFather) and redeploy.")
    from aiogram.client.default import DefaultBotProperties

    await dp.start_polling(Bot(token, default=DefaultBotProperties(parse_mode="HTML")))


if __name__ == "__main__":
    asyncio.run(main())
