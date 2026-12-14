import argparse

from .server import ROUTE, create_api_server
from .strategies import export_strategies, load_strategies
from .workshop import export_snapshot, load_workshop


def main():
    parser = argparse.ArgumentParser(description="API et export statique de l’atelier")
    parser.add_argument("--port", type=int, default=4178)
    parser.add_argument("--export", action="store_true")
    args = parser.parse_args()
    snapshot = load_workshop()
    strategies = load_strategies()
    if args.export:
        export_snapshot(snapshot)
        export_strategies(strategies)
        return
    with create_api_server(snapshot, args.port, strategies) as api:
        print(f"http://127.0.0.1:{api.server_port}{ROUTE}", flush=True)
        try:
            api.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
