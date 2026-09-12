import os
import pandas as pd
import geopandas as gpd
from datetime import datetime, timedelta
from sqlalchemy import create_engine, text
from sqlalchemy.dialects.mysql import insert
import urllib.parse
import urllib.request
import json
import time
import argparse

def insert_on_duplicate(table, conn, keys, data_iter):
    insert_stmt = insert(table.table).values(list(data_iter))
    on_duplicate_key_stmt = insert_stmt.on_duplicate_key_update(insert_stmt.inserted)
    conn.execute(on_duplicate_key_stmt)

def get_data(start_date = None, end_date = None, days = 7):
    base_url = "https://services2.arcgis.com/o1LYr96CpFkfsDJS/arcgis/rest/services/Crime_Map/FeatureServer/0/query?"
    descriptions = [
        ' MVC - PI',
        ' THEFT OF BICYCLE',
        ' ROADSIDE TEST',
        ' MVC - HIT & RUN',
        ' DANGEROUS OPERATION - TRAFFIC',
        ' MVC - FATALITY',
        ' MVC - FATALITY',
        ' IMPAIRED DRIVING'
    ]    
    descriptions_str = str(descriptions + [x.strip() for x in descriptions])[1:-1]    
    start_date_str = 'timestamp \'' + start_date.strftime('%Y-%m-%d') + '\'' if start_date is not None else f'current_timestamp - {str(days)}'
    end_date_str = 'timestamp \'' + end_date.strftime('%Y-%m-%d') + '\'' if end_date is not None else f'current_timestamp'
    
    #current_timestamp
    where = f'((date between {start_date_str} and {end_date_str}) and (description in ({descriptions_str}) or description like \'%MVC%\'))'
    query_params = dict(
        f='json',
        cacheHint='true',
        resultOffset=0,
        resultRecordCount=100,
        where=where,#'(((DATE%20BETWEEN%20CURRENT_TIMESTAMP%20-%2014%20AND%20CURRENT_TIMESTAMP)%20AND%20(CITY%20IN%20(%27BURLINGTON%27))%20AND%20(DESCRIPTION%20IN%20(%27%20MVC%20-%20FATALITY%27%2C%27%20MVC%20-%20PI%27))))',
        orderByFields='DATE DESC',
        outFields='*',
        returnGeometry='false',
        spatialRel='esriSpatialRelIntersects',
    )
    url = base_url + urllib.parse.urlencode(query_params, quote_via=urllib.parse.quote)
    df = pd.DataFrame()
    while True:
        print(url)
        with urllib.request.urlopen(url) as f:
            result = json.loads(f.read().decode('utf-8'))
            items = [x['attributes'] for x in result['features']]
            df = pd.concat([df, pd.DataFrame(items)])
            if result.get('exceededTransferLimit', False) == True:
                time.sleep(2 + (query_params['resultOffset']/query_params['resultRecordCount']))
                query_params['resultOffset'] = query_params['resultOffset'] + len(result['features'])
                url = base_url + urllib.parse.urlencode(query_params, quote_via=urllib.parse.quote)
            else:
                break
    return df

def write_data(engine, df: pd.DataFrame):
    chunksize = 1024
    with engine.connect() as conn:
        df = df.rename({'DATE': 'EPOCH'}, axis=1)
        df['DATE'] = pd.to_datetime(df['EPOCH'], unit='ms', utc=True)
        df['DESCRIPTION'] = df['DESCRIPTION'].apply(str.strip)
        df.drop(['OBJECTID', 'EPOCH'], axis=1).to_csv('./test.csv')
        df.drop(['OBJECTID', 'EPOCH'], axis=1).to_sql('hrps_data', conn, if_exists='append', index=False, method=insert_on_duplicate, chunksize=chunksize)

def get_latest_date(engine):
    with engine.connect() as conn:
        try:
            result = conn.execute(text("select max(date) from safe_streets_halton.hrps_data"))
            return result.first()[0].date()
        except:
            return None

def get_args():
    get_date = lambda s: datetime.strptime(s, "%Y-%m-%d")
    parser = argparse.ArgumentParser(
        prog='HRPS Crime Data Pipeline',
        description='Grabs and stores HRPS Traffic-related incident data in safe_streets_halton.hrps_data')
    parser.add_argument('-f', '--force_backfill', action='store_true')
    parser.add_argument('--add_2023', action='store_true')
    parser.add_argument('-s', '--start_date', type=get_date, default=None)
    parser.add_argument('-e', '--end_date', type=get_date, default=None)
    parser.add_argument('-d', '--days', type=int, default=7)
    parser.add_argument('-b', '--backfill_date', type=get_date, default=datetime(2023, 12, 1))
    args = parser.parse_args()
    return args

def create_table(engine):
    odf = gpd.read_file('./crime_map_jan_1_2024.geojson', ignore_geometry=True)
    odf['DATE'] = odf['DATE'].apply(lambda x: datetime.strptime(x, '%a, %d %b %Y %H:%M:%S %Z')) # localtime, need to convert
    odf['DESCRIPTION'] = odf['DESCRIPTION'].apply(str.strip)
    odf.head()
    
    with engine.connect() as conn:
        create_tables_query = open('create_tables_query.sql').read()
        conn.execute(text(create_tables_query))
        odf.drop("OBJECTID", axis=1).to_sql('hrps_data', conn, if_exists='append', method=insert_on_duplicate, index=False)
        conn.commit()

def add_2023_data(engine):
    odf = gpd.read_file('./crime_map_jan_1_2024.geojson', ignore_geometry=True)
    odf['DATE'] = odf['DATE'].apply(lambda x: datetime.strptime(x, '%a, %d %b %Y %H:%M:%S %Z')) # localtime, need to convert
    odf['DESCRIPTION'] = odf['DESCRIPTION'].apply(str.strip)
    odf.head()
    
    with engine.connect() as conn:
        odf.drop("OBJECTID", axis=1).to_sql('hrps_data', conn, if_exists='append', method=insert_on_duplicate, index=False)
        conn.commit()

START_DATE = None
DAYS = 7
END_DATE = None
BACKFILL_DATE = datetime(2023, 12, 1)
def run():
    args = get_args()
    # args = dict(start_date=START_DATE, days=DAYS, end_date=END_DATE, backfill_date=BACKFILL_DATE, force_backfill=None)
    df = None
    engine = create_engine(os.environ["DATABASE_URL"], echo=False, connect_args={"init_command": "SET SESSION time_zone='+00:00'"})
    
    latest_date = get_latest_date(engine)
    if latest_date is None: #if the table doesn't exist, or is empty, create and fill it
        create_table(engine)
        latest_date = get_latest_date(engine)
        
    if args.add_2023:
        add_2023_data(engine)
        print("Stored 2023 data and exiting")
        return

    if args.force_backfill:
        print("Forcing backfill")
        df = get_data(args.start_date, args.end_date)
    else:
        today = datetime.now().date()
        start_date = None if latest_date is not None and today - latest_date <= timedelta(days=args.days) else latest_date
        if start_date is not None and today - start_date >= timedelta(days=365): 
            start_date = today - timedelta(days=365) + timedelta(days=1)
        if start_date is not None and start_date < args.backfill_date:
            start_date = args.backfill_date
        print(f"Getting data. start_date={str(start_date if start_date else today - timedelta(days=args.days))}, end_date={today}, days={args.days}")
        df = get_data(start_date=start_date, end_date=None, days=args.days) 
    print("Writing to SQL")
    write_data(engine, df)
    print("Done.")

run()