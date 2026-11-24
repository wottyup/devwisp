"""Detached systemd restart receipts; models cannot mistake scheduling for success."""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import shlex
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path


def current_unit():
    try:
        for component in Path('/proc/self/cgroup').read_text().replace('\n', '/').split('/'):
            if re.fullmatch(r'[A-Za-z0-9_.@-]+\.service', component):
                return component
    except OSError:
        pass
    return None


def configure_restart(service, group, operation):
    unit = current_unit()
    database = next((row[2] for row in service.store.connection.execute('PRAGMA database_list') if row[1] == 'main'), '')
    if not unit or not database:
        return
    directory = Path(database).parent / 'operation-jobs'
    operation['restartJobId'] = operation['id'] + '-a' + str(operation['attempt'])
    receipt = directory / (operation['restartJobId'] + '.json')
    operation['restartReceipt'] = str(receipt)
    operation['restartUnit'] = unit
    operation['restartCommand'] = shlex.join([sys.executable, str(Path(__file__).resolve()), 'schedule',
        '--receipt', str(receipt), '--operation', operation['restartJobId'], '--unit', unit])
    if getattr(service, 'health_url', None):
        operation['restartCommand'] += ' --health-url ' + shlex.quote(service.health_url)


def read_receipt(operation):
    try:
        path = operation.get('restartReceipt')
        if not path:
            return None
        value = json.loads(Path(path).read_text())
        if (not isinstance(value, dict) or value.get('operation') != operation.get('restartJobId', operation['id'])
                or value.get('unit') != operation.get('restartUnit')
                or value.get('status') not in {'scheduled', 'running', 'succeeded', 'failed'}):
            return None
        return value
    except (OSError, ValueError, TypeError):
        return None


def write_receipt(path, value):
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_suffix(f'.{os.getpid()}.tmp')
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as output:
            json.dump(value, output, ensure_ascii=False)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def unit_state(unit):
    result = subprocess.run(['systemctl', 'show', unit, '--property=ActiveState,InvocationID,MainPID'],
                            capture_output=True, text=True, timeout=10, check=True)
    return dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line)


def schedule(path, operation_id, unit, health_url=None):
    if not re.fullmatch(r'[A-Za-z0-9_.@-]+\.service', unit) or unit != current_unit():
        raise ValueError('只能通过此助手重启当前 Dev Wisp 所属服务。')
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', operation_id):
        raise ValueError('无效的操作编号。')
    if health_url:
        parsed = urlsplit(health_url)
        if (parsed.scheme not in {'http', 'https'} or parsed.hostname not in {'127.0.0.1', '::1', 'localhost'}
                or parsed.username or parsed.password or parsed.path != '/health' or parsed.query or parsed.fragment):
            raise ValueError('服务健康检查必须使用本机 /health 地址。')
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # A permanent exclusive claim makes two schedules of the same operation
    # idempotent, even if either caller loses its response.
    claim = path.with_suffix('.claim')
    try:
        fd = os.open(claim, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.close(fd)
    except FileExistsError:
        existing = read_receipt({'restartReceipt': str(path), 'id': operation_id, 'restartUnit': unit})
        if existing is None:
            raise ValueError('上次重启安排结果尚未确认，不能安全重发。')
        return existing
    receipt = {'operation': operation_id, 'unit': unit, 'status': 'scheduled',
               'previousInvocation': unit_state(unit).get('InvocationID'),
               'healthUrl': health_url,
               'summary': '已安排独立服务重启，尚未完成健康检查。'}
    if not receipt['previousInvocation']:
        raise ValueError('无法确认当前服务实例，不安排重启。')
    write_receipt(path, receipt)
    try:
        subprocess.run(['systemd-run', '--quiet', '--collect', '--unit=devwisp-restart-' + operation_id,
            '--property=Type=exec', '--', sys.executable, str(Path(__file__).resolve()), 'execute',
            '--receipt', str(path), '--operation', operation_id, '--unit', unit],
            check=True, capture_output=True, text=True, timeout=15)
    except subprocess.TimeoutExpired:
        # The system manager may have accepted the job even though its reply
        # was lost. Keep the durable claim and await its receipt, never resend.
        raise
    except Exception:
        receipt.update(status='failed', summary='独立重启任务未成功安排；未自动重试。')
        write_receipt(path, receipt)
        raise
    return receipt


def healthy(url):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(url, timeout=2) as response:
            value = json.loads(response.read(16384))
            return response.status == 200 and isinstance(value, dict) and value.get('status') in {'ok', 'ready'}
    except (OSError, ValueError):
        return False


def execute(path, operation_id, unit):
    receipt = read_receipt({'restartReceipt': str(path), 'id': operation_id, 'restartUnit': unit})
    if receipt is None or receipt['status'] != 'scheduled':
        raise ValueError('没有匹配的待执行重启记录。')
    # The helper is already in another systemd unit. Give the requesting native
    # turn time to persist its final response before stopping its service.
    time.sleep(5)
    receipt.update(status='running', summary='正在重启服务并核对新服务实例和健康状态。')
    write_receipt(path, receipt)
    try:
        subprocess.run(['systemctl', 'restart', unit], check=True, capture_output=True, timeout=90)
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            state = unit_state(unit)
            if (state.get('ActiveState') == 'active' and int(state.get('MainPID', '0')) > 0
                    and state.get('InvocationID') and state['InvocationID'] != receipt['previousInvocation']):
                if receipt.get('healthUrl') and not healthy(receipt['healthUrl']):
                    time.sleep(1)
                    continue
                receipt.update(status='succeeded', invocation=state['InvocationID'], mainPid=state['MainPID'],
                    healthChecked=bool(receipt.get('healthUrl')),
                    summary='服务已重启，已确认新的服务实例处于 active 状态且主进程正在运行。'
                            + ('网页引擎健康检查已通过。' if receipt.get('healthUrl') else ''))
                write_receipt(path, receipt)
                return receipt
            time.sleep(1)
        raise TimeoutError('新服务实例未就绪')
    except Exception:
        receipt.update(status='failed', summary='服务重启或新实例状态检查失败；请查看服务日志，未自动再次重启。')
        write_receipt(path, receipt)
        raise


def watch_restart(service, group_id):
    watchers = getattr(service, '_restart_watchers', None)
    if watchers is None:
        watchers = service._restart_watchers = {}
    if group_id in watchers and not watchers[group_id].done():
        return

    async def watch():
        try:
            for _ in range(210):
                await asyncio.sleep(1)
                if service._closed:
                    return
                async with service._lock(group_id):
                    group = service.group(group_id)
                    operation = (group.get('run') or {}).get('operation')
                    if not operation or operation.get('status') != 'scheduled':
                        return
                    receipt = read_receipt(operation)
                    if receipt and receipt['status'] in {'succeeded', 'failed'}:
                        from .collaboration_execution import reconcile_restart
                        await reconcile_restart(service, group_id)
                        if service.on_group_changed:
                            await service.on_group_changed(group_id)
                        return
            group = service.group(group_id)
            service._stop(group, 'paused', '尚未收到独立重启任务的最终结果；请检查服务状态，不会自动重复重启。')
        except KeyError:
            pass
        finally:
            watchers.pop(group_id, None)
    watchers[group_id] = asyncio.create_task(watch())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['schedule', 'execute'])
    parser.add_argument('--receipt', required=True)
    parser.add_argument('--operation', required=True)
    parser.add_argument('--unit', required=True)
    parser.add_argument('--health-url')
    args = parser.parse_args()
    result = schedule(args.receipt, args.operation, args.unit, args.health_url) if args.action == 'schedule' else execute(args.receipt, args.operation, args.unit)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
